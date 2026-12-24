"use strict";
const { request, mapLimit } = require("./http");
const { MOODLE_HOST } = require("./config");
const log = require("./log");

let http = request;

/** POST a form to Moodle; resolves to parsed JSON, or null when unavailable. */
async function post(path, form, timeoutMs = 9000) {
  try {
    const res = await http(`https://${MOODLE_HOST}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "MoodleMobile 4.4.0" },
      body: new URLSearchParams(form).toString(),
      timeoutMs,
    });
    return res.json();
  } catch (e) {
    log.warn("moodle.unavailable", { fn: form.wsfunction || path, error: e });
    return null;
  }
}

const callWs = (token, wsfunction, extra = {}, timeoutMs) =>
  post("/webservice/rest/server.php", { wstoken: token, moodlewsrestformat: "json", wsfunction, ...extra }, timeoutMs);

/** Exchange credentials for a token. The password is never stored. */
async function login(username, password) {
  const r = await post("/login/token.php", { service: "moodle_mobile_app", username, password });
  if (r && r.token) return { ok: true, token: r.token };
  return { ok: false, error: r && r.errorcode === "invalidlogin" ? "bad_login" : "unreachable", detail: (r && r.error) || "" };
}

const mapCourses = (raw) =>
  (Array.isArray(raw) ? raw : []).map((c) => ({
    id: c.id,
    name: c.fullname || c.shortname || `Course #${c.id}`,
    progress: c.progress != null ? Math.round(c.progress) : null,
  }));

const mapDeadlines = (raw, nowSec) =>
  (raw && Array.isArray(raw.events) ? raw.events : [])
    .map((ev) => ({
      id: ev.id,
      name: ev.name || "Assignment",
      course: (ev.course && ev.course.fullname) || "",
      time: ev.timestart || ev.usermidnight || nowSec,
      url: ev.url || "",
    }))
    .sort((a, b) => a.time - b.time);

/** 8 of 10 -> 80. Scores of different tasks can only be compared as percentages. */
function percentOf(it) {
  const min = Number(it.grademin) || 0;
  const span = Number(it.grademax) - min;
  if (it.graderaw == null || it.graderaw === "" || !(span > 0)) return {};
  return { pct: Math.max(0, Math.min(100, Math.round(((Number(it.graderaw) - min) / span) * 100))) };
}

const mapGrades = (raw) =>
  ((raw && raw.usergrades && raw.usergrades[0] && raw.usergrades[0].gradeitems) || [])
    .filter((it) => it.itemname || it.itemtype === "course")
    .map((it) => ({
      name: it.itemtype === "course" ? "∑ Итого по курсу" : it.itemname,
      score: it.gradeformatted && it.gradeformatted !== "-" ? String(it.gradeformatted).replace(/<[^>]+>/g, "").trim() : "—",
      ...percentOf(it),
      ...(it.itemtype === "course" ? { total: true } : {}),
    }));

async function fetchGrades(token, userid, courses) {
  const list = await mapLimit(courses.slice(0, 10), 5, async (c) => ({
    course: c.name,
    id: c.id,
    items: mapGrades(await callWs(token, "gradereport_user_get_grade_items", { courseid: c.id, userid })),
  }));
  return list.filter((g) => g && g.items.length);
}

/** Everything the app shows for one account. */
async function fetchAccount(token, { sinceDays = 7, nowMs = Date.now() } = {}) {
  const info = await callWs(token, "core_webservice_get_site_info");
  if (!info) return { ok: false, error: "unreachable" };
  if (info.exception || !info.userid) return { ok: false, error: info.errorcode === "invalidtoken" ? "invalid_token" : "need_login" };
  const nowSec = Math.floor(nowMs / 1000);
  const [coursesRaw, calRaw] = await Promise.all([
    callWs(token, "core_enrol_get_users_courses", { userid: info.userid }),
    callWs(token, "core_calendar_get_action_events_by_timesort", { timesortfrom: nowSec - sinceDays * 86400, limitnum: 40 }),
  ]);
  const courses = mapCourses(coursesRaw);
  return {
    ok: true,
    info,
    courses: Array.isArray(coursesRaw) ? courses : null, // null: unknown, keep previous data
    deadlines: calRaw && Array.isArray(calRaw.events) ? mapDeadlines(calRaw, nowSec) : null,
    grades: await fetchGrades(token, info.userid, courses),
  };
}

/** Flatten {course, items[]} and legacy {course, item, grade} into rows. */
function normalizeGrades(raw) {
  const out = [];
  for (const g of Array.isArray(raw) ? raw : []) {
    if (!g) continue;
    const course = String(g.course || g.coursename || "Moodle").trim();
    for (const it of Array.isArray(g.items) ? g.items : [g]) {
      if (!it) continue;
      const item = String(it.name || it.item || "").trim();
      const score = String(it.score ?? it.grade ?? "").trim();
      if (item || score) out.push({ course, item: item || "Оценка", score });
    }
  }
  return out;
}

const hasScore = (s) => Boolean(s) && !["-", "—", "–"].includes(s);

/**
 * New or changed scores between two snapshots. Items with the same name inside
 * a course are told apart by position; otherwise two "Quiz" rows would look
 * like a grade that changes on every poll.
 */
function diffGrades(prev, cur) {
  const keyed = (rows) => {
    const seen = new Map();
    return rows.map((g) => {
      const base = `${g.course}|${g.item}`;
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      return [`${base}|${n}`, g];
    });
  };
  const before = new Map(keyed(normalizeGrades(prev)));
  const changes = [];
  for (const [k, g] of keyed(normalizeGrades(cur))) {
    if (!hasScore(g.score)) continue;
    const old = before.get(k);
    if (!old || old.score !== g.score) changes.push({ course: g.course, item: g.item, prev: old && hasScore(old.score) ? old.score : "", next: g.score });
  }
  return changes;
}

module.exports = { login, callWs, fetchAccount, normalizeGrades, diffGrades, mapDeadlines, mapCourses, mapGrades, _setHttp: (fn) => { http = fn || request; } };
