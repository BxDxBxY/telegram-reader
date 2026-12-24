"use strict";
// Writes user activity and profile changes into the database.
//
// Callers are responsible for identity: `user` must be verified (Telegram
// webhook or signed initData) or an anonymous web guest, and personal data
// (subscription, moodle, hemis…) must only be passed for verified users.
const { loadDb, saveDb } = require("./db");
const { applyReport } = require("./crowd");
const { createTicket } = require("./tickets");
const { normalizeGrades } = require("./moodle");
const { syncTrackedChannels, cleanChannelHandle } = require("./channels");
const { safeKey } = require("./storage/merge");
const { safeUrl } = require("./html");
const { isAdminId } = require("./config");
const { tashkentStamp, tashkentDate } = require("./time");
const log = require("./log");

const LANGS = ["uz", "ru", "en"];
const str = (v, max) => String(v ?? "").slice(0, max);
const isTgId = (id) => /^\d+$/.test(String(id || ""));
/** `undefined`/`null` means "not sent": keep the previous value. */
const pick = (next, prev, dflt) => (next !== undefined && next !== null && next !== "" ? next : prev !== undefined && prev !== null ? prev : dflt);
const listOr = (next, prev, max) => (Array.isArray(next) ? next.slice(0, max) : prev || []);

function incCounter(obj, key, delta = 1) {
  const k = String(key || "").trim().slice(0, 80);
  if (!k || !safeKey(k)) return;
  obj[k] = (obj[k] || 0) + delta;
}

const newUser = (uid, now) => ({
  id: uid, first_name: "", last_name: "", username: "", phone: "", language_code: "", preferred_lang: "",
  first_seen: now, last_seen: now, actions_count: 0, sources: [], top_actions: {}, last_actions: [],
  attending_events: [], blocked: false, is_pro: false, admin_note: "", sent_messages: [],
});

const displayName = (u, dflt) => [u.first_name, u.last_name].filter(Boolean).join(" ") || dflt;

const ACTION_COUNTERS = {
  open_room: "rooms", bot_room: "rooms",
  select_block: "blocks", bot_block: "blocks",
  search_query: "searches", bot_search: "searches",
  open_teacher: "teachers", bot_teacher: "teachers",
  open_student: "students", bot_student: "students",
};

function updateProfile(u, user, { action, detail, source }, now) {
  for (const f of ["first_name", "last_name", "username", "language_code"]) if (user[f]) u[f] = str(user[f], 64);
  const phone = user.phone || user.phone_number;
  if (phone) u.phone = str(phone, 32);
  if (LANGS.includes(user.preferred_lang)) u.preferred_lang = user.preferred_lang;
  if ((action === "change_lang" || action === "bot_lang") && LANGS.includes(detail)) u.preferred_lang = detail;
  if (source === "bot") u.bot_blocked = false; // they are talking to the bot again
  u.last_seen = now;
  u.actions_count = (u.actions_count || 0) + 1;
  u.sources = Array.isArray(u.sources) ? u.sources : [];
  if (source && !u.sources.includes(source)) u.sources.push(str(source, 24));
  u.top_actions = u.top_actions || {};
  incCounter(u.top_actions, action);
  u.last_actions = [{ ts: now, action, detail: str(detail, 140) }, ...(u.last_actions || [])].slice(0, 60);
}

function toggleAttendance(u, ev, now) {
  const id = str(ev.id, 80);
  const rest = (u.attending_events || []).filter((e) => e.id !== id);
  if (ev.remove) {
    u.attending_events = rest;
    return;
  }
  if (rest.length !== (u.attending_events || []).length) return; // already attending
  u.attending_events = [
    {
      id,
      title: str(ev.title, 140),
      date: /^\d{4}-\d{2}-\d{2}$/.test(ev.date) ? ev.date : tashkentDate(),
      time: /^\d{2}:\d{2}$/.test(ev.time) ? ev.time : "14:00",
      location: str(ev.location || "UWED", 100),
      channel_name: str(ev.channel_name || "@uwed_official", 60),
      tg_link: /^https:\/\/t\.me\//.test(safeUrl(ev.tg_link)) ? safeUrl(ev.tg_link) : "https://t.me/uwed_official",
      added_at: now,
    },
    ...rest,
  ].slice(0, 40);
}

const compactEvent = (e) => ({
  d: Number(e.d ?? e.week_day ?? 0),
  s: Number(e.s ?? e.slot_id ?? 0),
  t: str(e.t || e.title || e.lesson_name, 90),
  r: str(e.r || e.room_number, 24),
  i: str(e.i || e.instructor, 60),
  ...(e.st || e.study_type ? { st: str(e.st || e.study_type, 20) } : {}),
});

function saveSubscription(db, uid, chatId, sub, profile, now) {
  if (sub.remove) {
    delete db.subscriptions[uid];
    return;
  }
  const prev = db.subscriptions[uid] || {};
  const targetId = str(sub.target_id, 120);
  const sameTarget = prev.target_id === targetId;
  const events = Array.isArray(sub.cached_events) && sub.cached_events.length
    ? sub.cached_events.slice(0, 80).map(compactEvent).filter((e) => e.d >= 1 && e.d <= 7 && e.s >= 1 && e.s <= 8)
    : null;
  const week = /^\d{4}-\d{2}-\d{2}$/.test(sub.week || "") ? sub.week : null;
  const { cached_groups, cached_week, cached_ms, ...rest } = prev;
  db.subscriptions[uid] = {
    ...rest,
    uid,
    chat_id: chatId || prev.chat_id || "",
    kind: str(pick(sub.kind, prev.kind, "STUDENT"), 16),
    target_id: targetId,
    title: str(pick(sub.title, sameTarget ? prev.title : "", ""), 140),
    lang: pick(sub.lang, profile.preferred_lang || prev.lang, "ru"),
    notify: sub.notify !== false,
    // Never keep another person's timetable after switching the pinned profile.
    cached_events: events || (sameTarget ? prev.cached_events || [] : []),
    // Without a known week the server refreshes the timetable on the next tick.
    ...(events && week ? { cached_week: week, cached_ms: Date.now() } : sameTarget && !events ? { cached_week, cached_ms } : {}),
    ...(sameTarget && cached_groups ? { cached_groups } : {}),
    last_notified_slot: prev.last_notified_slot || null,
    last_morning_digest: prev.last_morning_digest || null,
    notified_exams: prev.notified_exams || {},
    updated_at: now,
  };
}

const PREF_FIELDS = ["notify_classes", "notify_grades", "notify_deadlines", "morning_digest", "morning_digest_time", "lead_time_mins"];

function saveMoodle(db, u, uid, chatId, m, now) {
  if (m.disconnect) {
    // Forget the account, but keep notification preferences.
    const prev = db.moodle_users[uid];
    if (prev && prev.userid && db.verified_moodle_links) delete db.verified_moodle_links[String(prev.userid)];
    delete db.moodle_users[uid];
    const prefs = Object.fromEntries(PREF_FIELDS.filter((k) => prev && prev[k] !== undefined).map((k) => [k, prev[k]]));
    if (Object.keys(prefs).length) db.moodle_users[uid] = { uid, chat_id: prev.chat_id || "", ...prefs };
    if (u.moodle) u.moodle = { ...u.moodle, verified: false, updated_at: now };
    return;
  }
  if (!m.token && !m.username && !m.update_prefs) return;
  const prev = db.moodle_users[uid] || {};
  const newToken = m.token && m.token !== prev.token;
  const hasToken = Boolean(m.token || prev.token);
  const grades = listOr(m.grades, prev.grades, 40);
  const flag = (k) => (m[k] !== undefined && m[k] !== null ? Boolean(m[k]) : prev[k] !== false);
  const rec = {
    ...prev,
    uid,
    chat_id: chatId || prev.chat_id || "",
    token: str(m.token || prev.token, 128),
    username: str(pick(m.username, prev.username, ""), 80),
    fullname: str(pick(m.fullname, prev.fullname, m.username || ""), 120),
    userid: pick(m.userid, prev.userid, null),
    verified: hasToken,
    verified_at: prev.verified_at || (hasToken ? now : null),
    courses: listOr(m.courses, prev.courses, 40),
    deadlines: listOr(m.deadlines, prev.deadlines, 60),
    grades,
    last_grades: Array.isArray(prev.last_grades) && prev.last_grades.length ? prev.last_grades : normalizeGrades(grades),
    notified_deadlines: prev.notified_deadlines || {},
    notify_classes: flag("notify_classes"),
    notify_grades: flag("notify_grades"),
    notify_deadlines: flag("notify_deadlines"),
    morning_digest: flag("morning_digest"),
    morning_digest_time: /^([01]\d|2[0-3]):[0-5]\d$/.test(m.morning_digest_time || "") ? m.morning_digest_time : prev.morning_digest_time || "07:45",
    lead_time_mins: Math.max(5, Math.min(60, Number(m.lead_time_mins) || prev.lead_time_mins || 20)),
    last_moodle_poll_ts: prev.last_moodle_poll_ts || Date.now(),
    updated_at: now,
  };
  if (newToken) Object.assign(rec, { token_invalid: false, expiry_notified: false });
  db.moodle_users[uid] = rec;
  if (hasToken && rec.userid) {
    db.verified_moodle_links = db.verified_moodle_links || {};
    db.verified_moodle_links[String(rec.userid)] = uid;
  }
  if (hasToken) u.moodle = { verified: true, username: rec.username, fullname: rec.fullname, userid: rec.userid, updated_at: now };
}

/** Summary only: HEMIS passwords and tokens never reach the server database. */
function saveHemis(db, u, uid, chatId, h, now) {
  if (!(h.full_name || h.gpa != null || Array.isArray(h.exams) || h.attendance)) return;
  const prev = db.hemis_users[uid] || {};
  const rec = {
    ...prev,
    uid,
    chat_id: chatId || prev.chat_id || "",
    period: str(pick(h.period, prev.period, ""), 60),
    gpa: pick(h.gpa, prev.gpa, null),
    attendance: pick(h.attendance, prev.attendance, null),
    contract: pick(h.contract, prev.contract, null),
    gpa_list: listOr(h.gpa_list, prev.gpa_list, 12),
    exams: listOr(h.exams, prev.exams, 25),
    documents: listOr(h.documents, prev.documents, 20),
    performance: listOr(h.performance, prev.performance, 30),
    subjects: listOr(h.subjects, prev.subjects, 20),
    notified_exams: prev.notified_exams || {},
    updated_at: now,
  };
  for (const f of ["full_name", "student_id", "group", "faculty", "level"]) rec[f] = str(pick(h[f], prev[f], ""), 120);
  db.hemis_users[uid] = rec;
  u.hemis = { full_name: rec.full_name, group: rec.group, gpa: rec.gpa, updated_at: now };
}

function addCampusEvent(db, ev, now) {
  const title = str(ev.title, 200).trim();
  if (!title) return;
  const desc = str(ev.description, 1500);
  db.campus_events = [
    {
      id: `ev_${Date.now()}`,
      category: str(ev.category || "campus", 24),
      title_uz: title, title_ru: title, title_en: title,
      date: /^\d{4}-\d{2}-\d{2}$/.test(ev.date) ? ev.date : now.slice(0, 10),
      time: /^\d{2}:\d{2}$/.test(ev.time) ? ev.time : "14:00",
      location: str(ev.location || "UWED Campus", 120),
      channel_name: str(ev.channel_name || "@uwed_official", 60),
      tg_link: safeUrl(ev.tg_link) || "https://t.me/uwed_official",
      desc_uz: desc, desc_ru: desc, desc_en: desc,
      submitted_by: "admin", is_scheduled_event: true, approved: true, created_at: now,
    },
    ...db.campus_events,
  ].slice(0, 60);
}

/** Apply one action to an already loaded database (no I/O). */
function applyAction(db, input) {
  const { user = {}, action = "unknown", detail = "", meta = {}, source = "miniapp" } = input;
  const { feedback, room_report, subscription, campus_event, event_attendance, moodle, hemis } = input;
  const now = tashkentStamp();
  const uid = str(user.id || user.user_id || "anon", 40);
  if (!safeKey(uid)) return {};
  const chatId = str(user.chat_id || (isTgId(uid) ? uid : ""), 40);
  const act = str(action, 60);

  const u = db.users[uid] || (db.users[uid] = newUser(uid, now));
  updateProfile(u, user, { action: act, detail, source }, now);
  incCounter(db.counters.actions, act);
  if (ACTION_COUNTERS[act]) incCounter(db.counters[ACTION_COUNTERS[act]], detail);

  const out = { user: u };
  if (event_attendance && event_attendance.id) toggleAttendance(u, event_attendance, now);
  if (feedback && feedback.message) {
    out.ticket = createTicket(db, {
      uid, name: displayName(u, "Anonymous"), username: u.username ? `@${u.username}` : "",
      phone: feedback.phone || u.phone, category: feedback.category, rating: feedback.rating, message: feedback.message,
    });
  }
  if (room_report && room_report.room) applyReport(db.room_reports, { ...room_report, uid, by: u.first_name || u.username || "Student" });
  if (subscription && subscription.target_id) saveSubscription(db, uid, chatId, subscription, u, now);
  if (moodle) saveMoodle(db, u, uid, chatId, moodle, now);
  if (hemis) saveHemis(db, u, uid, chatId, hemis, now);
  if (campus_event && isAdminId(uid)) addCampusEvent(db, campus_event, now);

  let safeMeta = {};
  try {
    if (meta && typeof meta === "object" && JSON.stringify(meta).length <= 500) safeMeta = meta;
  } catch (_) {
    // circular/unserialisable meta carries no value
  }
  db.events = [
    { ts: now, uid, name: displayName(u, "Guest"), username: u.username ? `@${u.username}` : "", phone: u.phone || "", source, action: act, detail: str(detail, 140), meta: safeMeta },
    ...db.events,
  ].slice(0, 300);
  return out;
}

const URGENT_ACTIONS = new Set(["change_lang", "bot_lang", "save_settings"]);
const isUrgent = (x) =>
  Boolean(x.feedback || x.room_report || x.subscription || x.campus_event || x.event_attendance || x.moodle || x.hemis || URGENT_ACTIONS.has(x.action));

/** Record one action (or a batch) and persist. Returns the database, or null on failure. */
async function recordTelemetry(input) {
  const batch = Array.isArray(input) ? input : [input];
  try {
    const db = await loadDb();
    let last = {};
    for (const x of batch) last = applyAction(db, x);
    const res = await saveDb(db, batch.some(isUrgent));
    if (!res.ok) log.warn("record.not_saved", { reason: res.error, actions: batch.length });
    return db;
  } catch (e) {
    log.error("record.failed", { error: e });
    return null;
  }
}

async function adminControlUser({ target_uid, set_blocked, admin_note, sent_message, set_pro }) {
  const db = await loadDb(true);
  const uid = String(target_uid || "").trim();
  if (!uid || !safeKey(uid)) return db;
  const now = tashkentStamp();
  const u = db.users[uid] || (db.users[uid] = { ...newUser(uid, now), first_name: "User", language_code: "uz", preferred_lang: "uz" });
  if (typeof set_blocked === "boolean" && !isAdminId(uid)) u.blocked = set_blocked;
  if (typeof set_pro === "boolean") u.is_pro = set_pro;
  if (typeof admin_note === "string") u.admin_note = admin_note.slice(0, 300);
  if (sent_message) u.sent_messages = [{ ts: now, text: str(sent_message, 1000) }, ...(u.sent_messages || [])].slice(0, 30);
  await saveDb(db, true);
  return db;
}

async function adminManageChannels({ action, channel }) {
  const db = await loadDb(true);
  const clean = cleanChannelHandle(channel);
  const has = db.tracked_channels.map(cleanChannelHandle);
  if (action === "add" && clean && !has.includes(clean)) db.tracked_channels.push(clean);
  if (action === "remove" && clean) {
    db.tracked_channels = db.tracked_channels.filter((c) => cleanChannelHandle(c) !== clean);
    db.channel_posts = db.channel_posts.filter((p) => cleanChannelHandle(p.channel_name) !== clean);
  }
  await syncTrackedChannels(db);
  await saveDb(db, true);
  return db;
}

async function adminSetMaintenance({ enabled }) {
  const db = await loadDb(true);
  db.maintenance_mode = Boolean(enabled);
  await saveDb(db, true);
  return db;
}

/** Keep the document small: anonymous guests and long-tail counters expire. */
function pruneDb(db) {
  const guests = Object.values(db.users).filter((u) => u && !isTgId(u.id)).sort((a, b) => String(b.last_seen).localeCompare(String(a.last_seen)));
  for (const g of guests.slice(300)) if (!g.blocked) delete db.users[g.id];
  for (const [name, map] of Object.entries(db.counters)) {
    const keys = Object.entries(map).sort((a, b) => b[1] - a[1]);
    if (keys.length > 1200) db.counters[name] = Object.fromEntries(keys.slice(0, 800));
  }
}

module.exports = { recordTelemetry, applyAction, adminControlUser, adminManageChannels, adminSetMaintenance, pruneDb };
