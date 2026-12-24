"use strict";
// Timetables as people see them: the regular feed plus exams and other special
// sessions, which the university publishes only in the per-room feeds.
const { uwedGet, snapshotAnswer, toLiveEvent } = require("./upstream");
const { loadSnapshot } = require("./snapshot");
const { mapLimit } = require("./http");
const { samePerson, groupTokens } = require("./text");
const { clock, addDaysIso, SLOTS } = require("./time");
const log = require("./log");

const EVENTS_PATH = "/public/timetable/v1/events/list";
const REGULAR = new Set(["", "ACADEMIC", "TRIMESTER", "LESSON"]);
const isSpecial = (st) => !REGULAR.has(String(st || "").toUpperCase());
const isExam = (st) => /MIDTERM|FINAL|EXAM/.test(String(st || "").toUpperCase());

const isGroupId = (id) => /^grp[:_]/.test(id);

const WEEK_TTL_MS = 10 * 60 * 1000;
const WEEK_RETRY_MS = 2 * 60 * 1000; // after an incomplete scan
const SCAN_WORKERS = 24;
const SNAPSHOT_FRESH_MS = 4 * 3600 * 1000;
const weeks = new Map(); // `${week}:${lang}` -> { until, complete, items }
const inflight = new Map();

/**
 * Monday of the week to show by default. Once Saturday's last class is over the
 * interesting week is already the next one.
 */
function scheduleMonday(nowMs = Date.now()) {
  const c = clock(nowMs);
  const over = c.day === 0 || (c.day === 6 && c.mins >= SLOTS[SLOTS.length - 1].endMins);
  return over ? addDaysIso(c.monday, 7) : c.monday;
}

const str = (v) => String(v || "").trim();

function toItem(e, rid) {
  return {
    d: e.week_day, s: e.slot_id, t: str(e.title || e.lesson_name), i: str(e.instructor), tid: str(e.teacher_id), rid,
    r: str(e.room_number), g: str(e.groups), st: str(e.study_type), ty: str(e.type), ln: str(e.lesson_name), lf: str(e.lesson_format),
  };
}

/**
 * Everything held in all rooms during a week. The university has no feed for
 * exams or for groups, so both are picked out of the room feeds.
 * `complete` is false when too many rooms did not answer.
 */
async function getWeek(week, lang = "uz") {
  const key = `${week}:${lang}`;
  const hit = weeks.get(key);
  if (hit && Date.now() < hit.until) return hit;
  if (inflight.has(key)) return inflight.get(key);

  const p = scanWeek(week, lang).then((fresh) => {
    // An older complete answer is better than a new one with holes.
    const feed = !fresh.complete && hit && hit.complete ? { ...hit } : fresh;
    feed.until = Date.now() + (fresh.complete ? WEEK_TTL_MS : WEEK_RETRY_MS);
    weeks.delete(key);
    weeks.set(key, feed);
    if (weeks.size > 8) weeks.delete(weeks.keys().next().value);
    return feed;
  });
  inflight.set(key, p);
  try {
    return await p;
  } finally {
    inflight.delete(key);
  }
}

async function scanWeek(week, lang) {
  const snap = await loadSnapshot();
  const items = [];
  // A fresh cloud harvest already holds this week's room feeds, which saves
  // ~240 upstream requests per scan.
  if (snap.week_monday === week && snap.directory_at && Date.now() - snap.updated_at < SNAPSHOT_FRESH_MS) {
    for (const [rid, list] of Object.entries(snap.events || {})) for (const e of list) items.push(toItem(toLiveEvent(e), rid));
    return { items, complete: true };
  }
  const ids = (snap.rooms || []).map((r) => r && r.id).filter(Boolean);
  const deadline = Date.now() + 18000;
  let answered = 0;
  let failed = 0;
  const giveUp = () => Date.now() > deadline || (!answered && failed >= SCAN_WORKERS); // the university is down
  await mapLimit(ids, SCAN_WORKERS, async (rid) => {
    const res = await uwedGet(EVENTS_PATH, { request_id: rid, type: "ROOM", start_time: week }, lang);
    // Another week's snapshot must not be shown as this week's.
    if (res.fallback) { failed++; return; }
    answered++;
    for (const e of res.data || []) items.push(toItem(e, rid));
  }, giveUp);
  return { items, complete: answered > 0 && answered >= ids.length * 0.8 };
}

/** Flat list of the week's exams, consultations, club meetings… in all rooms. */
const getSpecials = async (week, lang) => (await getWeek(week, lang)).items.filter((e) => isSpecial(e.st));

/** Exams replace the regular class in the same slot; input is not modified. */
function mergeSpecials(events, extra) {
  const bySlot = new Map();
  const out = events.slice();
  out.forEach((e, i) => bySlot.set(`${e.week_day}_${e.slot_id}`, i));
  for (const ex of extra) {
    const k = `${ex.week_day}_${ex.slot_id}`;
    if (bySlot.has(k)) out[bySlot.get(k)] = ex;
    else {
      bySlot.set(k, out.length);
      out.push(ex);
    }
  }
  return out;
}

/** Which of these sessions belong to this student, group or teacher. Pure. */
function matchSpecials(items, { type, id, events = [], snap = {} }) {
  let match;
  if (type === "TEACHER") {
    const t = (snap.teachers || []).find((x) => x.id === id);
    const name = (t && t.full_name) || (events.find((e) => e.instructor) || {}).instructor || "";
    match = (e) => (e.tid ? e.tid === id : Boolean(name && samePerson(e.i, name)));
  } else {
    const groups = new Set();
    if (isGroupId(id)) groupTokens(id).forEach((g) => groups.add(g)); // only this group, not its co-scheduled siblings
    else {
      for (const e of events) groupTokens(e.groups).forEach((g) => groups.add(g));
      const st = (snap.students || []).find((s) => s.id === id || s.student_id === id);
      if (st) groupTokens(st.group || st.group_name).forEach((g) => groups.add(g));
    }
    if (!groups.size) return [];
    match = (e) => groupTokens(e.g).some((g) => groups.has(g));
  }
  const seen = new Set();
  const out = [];
  for (const e of items) {
    const k = `${e.d}_${e.s}_${e.r}`;
    if (seen.has(k) || !match(e)) continue;
    seen.add(k);
    out.push(toLiveEvent(e));
  }
  return out;
}

/** Groups exist only as labels on classes: the university has no timetable to ask for. */
async function getGroupSchedule(id, week, lang) {
  const { items, complete } = await getWeek(week, lang);
  const extra = matchSpecials(items.filter((e) => isSpecial(e.st)), { type: "STUDENT", id });
  if (!complete) {
    const stored = snapshotAnswer(await loadSnapshot(), EVENTS_PATH, { request_id: id, type: "STUDENT", start_time: week });
    return { ...stored, data: mergeSpecials(stored.data, extra) };
  }
  const regular = matchSpecials(items.filter((e) => !isSpecial(e.st)), { type: "STUDENT", id });
  return { success: true, data: mergeSpecials(regular, extra) };
}

/** Full schedule of a room, teacher, student or group for one week. */
async function getSchedule({ type, id, week = scheduleMonday(), lang = "uz" }) {
  if (type === "STUDENT" && isGroupId(id)) return getGroupSchedule(id, week, lang);
  const res = await uwedGet(EVENTS_PATH, { request_id: id, type, start_time: week }, lang);
  const events = Array.isArray(res.data) ? res.data : [];
  if (type === "ROOM") return { ...res, data: events };
  try {
    const snap = await loadSnapshot();
    const extra = matchSpecials(await getSpecials(week, lang), { type, id, events, snap });
    return { ...res, data: mergeSpecials(events, extra) };
  } catch (e) {
    log.warn("schedule.specials_failed", { type, error: e });
    return { ...res, data: events };
  }
}

module.exports = { getSchedule, getSpecials, _clearWeeks: () => weeks.clear(), matchSpecials, mergeSpecials, scheduleMonday, isSpecial, isExam, EVENTS_PATH };
