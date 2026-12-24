"use strict";
// Public timetable API. Handlers receive ({ req, res, q, lang, week }).
const { uwedGet, clearUpstreamCache } = require("../upstream");
const { loadSnapshot, countEvents } = require("../snapshot");
const { getSchedule, getSpecials, EVENTS_PATH } = require("../schedule");
const { buildScheduleIcs } = require("../ics");
const { buildProfile } = require("../profile");
const { searchAll } = require("../search");
const { listPosts } = require("../lostfound");
const { visibleEvents } = require("./public-state");
const { loadDb } = require("../db");
const { searchTeachers, searchStudents } = require("../people");
const { mapLimit } = require("../http");
const { noStore } = require("./respond");
const { clock, tashkentDate } = require("../time");
const { allow, clientIp } = require("../ratelimit");

const ROOM = "ROOM";
const typeOf = (t, dflt = ROOM) => (["ROOM", "TEACHER", "STUDENT", "GROUP"].includes(String(t || "").toUpperCase()) ? String(t).toUpperCase() : dflt);

/** Send data, but let the CDN keep only complete live answers. */
function reply(res, data) {
  if (data.fallback || data.stale || data.partial) noStore(res);
  return res.status(200).json(data);
}

async function systemFix({ req, res }) {
  noStore(res);
  // Clearing caches costs upstream traffic, so nobody gets to do it in a loop.
  if (allow(`fix:${clientIp(req)}`, 3, 60000)) clearUpstreamCache();
  const s = await loadSnapshot(true);
  return res.status(200).json({
    success: true, fixed: true, mode: "autonomous_snapshot",
    rooms_count: s.rooms.length, teachers_count: s.teachers.length, slots_count: s.slots.length, events_count: countEvents(s.events),
    updated_at: s.updated_at, source: s.source || "snapshot",
  });
}

/** ?light=1 - directories only; ?only=events - the (large) timetable only. */
async function snapshot({ req, res }) {
  const s = await loadSnapshot();
  const meta = { success: true, updated_at: s.updated_at || null, week_monday: s.week_monday || null, no_classes: Boolean(s.verified_empty) };
  if (req.query.only === "events") return res.status(200).json({ ...meta, events: s.events || {} });
  const light = ["1", "true"].includes(String(req.query.light));
  return res.status(200).json({ ...meta, slots: s.slots, rooms: s.rooms, teachers: s.teachers, events: light ? {} : s.events || {} });
}

async function specials({ res, lang, week }) {
  const items = await getSpecials(week, lang);
  return res.status(200).json({ success: true, week, count: items.length, items });
}

async function events({ req, res, lang, week }) {
  const id = String(req.query.id || req.query.request_id || "").trim();
  if (!id) return res.status(400).json({ success: false, error: "Missing id" });
  const type = typeOf(req.query.type);
  const s = await getSchedule({ type, id, week, lang });
  return reply(res, { ...s, week, ...(type === "TEACHER" ? { profile: buildProfile(s.data, week, clock()) } : {}) });
}

async function profile({ req, res, lang, week }) {
  const id = String(req.query.id || "").trim();
  if (!id) return res.status(400).json({ success: false, error: "Missing id" });
  const type = typeOf(req.query.type, "TEACHER");
  const s = await getSchedule({ type, id, week, lang });
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120"); // "now" changes quickly
  return reply(res, { success: true, id, type, fallback: s.fallback, stale: s.stale, stale_week: s.stale_week, profile: buildProfile(s.data, week, clock()) });
}

function firstPerSlot(list, map) {
  const by = new Map();
  for (const e of list) {
    const x = map(e);
    if (x.d && x.s && !by.has(`${x.d}_${x.s}`)) by.set(`${x.d}_${x.s}`, x);
  }
  return [...by.values()];
}

const t = (v) => String(v || "").trim();
const compactRoomEvent = (e) => ({
  d: e.week_day, s: e.slot_id, t: t(e.title), i: t(e.instructor), tid: t(e.teacher_id), c: t(e.code), sp: t(e.speciality_names),
  lt: t(e.type), st: t(e.study_type), ln: t(e.lesson_name), lf: t(e.lesson_format), grp: t(e.groups),
});

async function batchRoomEvents({ req, res, lang, week }) {
  const ids = t(req.query.ids).split(",").map((x) => x.trim()).filter(Boolean).slice(0, 30);
  const out = {};
  let partial = false;
  await mapLimit(ids, 12, async (id) => {
    const r = await uwedGet(EVENTS_PATH, { request_id: id, type: ROOM, start_time: week }, lang);
    // A live empty answer means the room is free; only a failed call may fall
    // back to the snapshot (uwedGet does that and sets `fallback`).
    if (r.fallback || r.stale) partial = true;
    out[id] = firstPerSlot(r.data || [], compactRoomEvent);
  });
  return reply(res, { success: true, live: !partial, partial, week, timestamp: new Date().toISOString(), events: out });
}

async function exportIcs({ req, res, lang, week }) {
  const q = req.query;
  const title = t(q.title) || "UWED Schedule";
  let ics;
  if (String(q.type).toUpperCase() === "CAMPUS_EVENT") {
    const ev = { id: `event-${t(q.date)}-${t(q.time)}`, title, date: t(q.date) || tashkentDate(), time: t(q.time) || "14:00", location: t(q.location) || "UWED Campus", tg_link: "" };
    ({ ics } = buildScheduleIcs({ title, attendingEvents: [ev] }));
  } else {
    const id = t(q.id);
    if (!id) return res.status(400).json({ success: false, error: "Missing id" });
    const s = await getSchedule({ type: typeOf(q.type, "STUDENT"), id, week, lang });
    if (s.fallback || s.stale) noStore(res);
    ({ ics } = buildScheduleIcs({ title, period: q.period === "weekly" ? "weekly" : "monthly", baseDateStr: week, events: s.data }));
  }
  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="uwed_schedule.ics"');
  return res.status(200).send(ics);
}

/** One box to find rooms, teachers, groups, students, events and lost items. */
async function globalSearch({ req, res, q, lang }) {
  if (q.length < 2) return res.status(200).json({ success: true, query: q, results: {} });
  if (!allow(`search:${clientIp(req)}`, 60, 60000)) return res.status(429).json({ success: false, error: "too_many_requests" });
  const wantStudents = q.length >= 3 && !/^[a-dа-д]?-?\d+$/i.test(q); // "B-201" is a room, not a name
  const [snap, db, students] = await Promise.all([
    loadSnapshot(),
    loadDb(),
    wantStudents ? searchStudents(q, lang) : { data: [] },
  ]);
  const results = searchAll(q, { snap, students: students.data || [], events: visibleEvents(db, false), lostFound: listPosts(db), lang });
  const total = Object.values(results).reduce((n, l) => n + l.length, 0);
  return reply(res, { success: true, query: q, total, results, partial: Boolean(students.fallback) });
}

module.exports = {
  system_fix: systemFix,
  system_status: systemFix,
  snapshot,
  specials,
  slots: async ({ res, lang }) => reply(res, await uwedGet("/public/timetable/v1/slots/by/academic/year", { academic_year_id: "null" }, lang)),
  faqs: async ({ res, q, lang }) => reply(res, await uwedGet("/faq/public/v1/faqs", q ? { search: q } : {}, lang, { host: "my.uwed.uz" })),
  departments: async ({ res, lang }) => reply(res, await uwedGet("/v1/departments", {}, lang)),
  search_teachers: async ({ res, q, lang }) => reply(res, await searchTeachers(q, lang)),
  search_students: async ({ res, q, lang }) => reply(res, await searchStudents(q, lang)),
  search_rooms: async ({ res, q, lang }) => reply(res, q.length < 2 ? { success: true, data: [] } : await uwedGet("/public/timetable/v1/search/rooms", { search: q }, lang)),
  search: globalSearch,
  events,
  profile,
  export_ics: exportIcs,
  batch_room_events: batchRoomEvents,
};
