"use strict";
// Builds a fresh campus snapshot directly from manage.uwed.uz, in the cloud, so
// the service no longer depends on a PC inside the university being online.
const { fetchLive } = require("./upstream");
const { mapLimit } = require("./http");
const { scheduleMonday, EVENTS_PATH } = require("./schedule");
const { countEvents, referenceOf } = require("./snapshot");
const log = require("./log");

const ROOM_QUERIES = ["A-", "B-", "C-", "D-", "E-", "A", "B", "D", "Coworking", "Majlislar"];
const TEACHER_QUERIES = (
  "al ab ax az ba be bo da di ga gu ha ho ib ik il im in ir is ja jo ka ko ma me mi mu na no nu ol om or os ot " +
  "pa pu qa qu ra re ri ro ru sa se si so su sh ch ta ti to tu ul um ur us va xa xo xu ya yo yu za zo zu"
).split(" ");
const CLASSROOM_TYPES = new Set(["PRACTICE", "LECTURE", "LANGUAGE_LAB", "COMPUTER", "SPORT_CENTER"]);
const DIRECTORY_TTL_MS = 24 * 3600 * 1000;
const MAX_FAILED_SHARE = 0.1;

function floorOf(number, name) {
  if (/^\d/.test(number)) return Number(number[0]);
  const m = /-0*([1-9])\d{1,2}/.exec(name);
  return m ? Number(m[1]) : null;
}

function normalizeRoom(r) {
  const name = String(r.name || r.room_name || "").trim();
  const number = String(r.number || r.room_number || "").trim();
  const type = r.type || r.room_type || "PRACTICE";
  return {
    ...r, name, room_name: name, number, room_number: number, type, room_type: type,
    building: r.building || (name ? name[0].toUpperCase() : "A"),
    floor: r.floor ?? floorOf(number, name),
    capacity: r.capacity ?? 30,
  };
}

function compactEvent(e) {
  const out = {
    d: e.week_day, s: e.slot_id, t: String(e.title || e.lesson_name || "").trim(), i: String(e.instructor || "").trim(),
    g: e.groups, r: e.room_number, tid: e.teacher_id, st: e.study_type, ty: e.type,
    ln: String(e.lesson_name || "").slice(0, 160), lf: e.lesson_format,
  };
  for (const k of Object.keys(out)) if (out[k] === null || out[k] === undefined || out[k] === "") delete out[k];
  return out;
}

/** Collect distinct records from many prefix searches; tolerate a few failures. */
async function crawl(get, path, queries, shouldStop) {
  const found = new Map();
  let failed = 0;
  await mapLimit(queries, 10, async (search) => {
    try {
      const res = await get(path, { search });
      for (const x of Array.isArray(res.data) ? res.data : []) if (x && x.id && !found.has(String(x.id))) found.set(String(x.id), x);
    } catch (_) {
      failed++;
    }
  }, shouldStop);
  return { list: [...found.values()], complete: failed === 0 && !shouldStop() };
}

/**
 * @returns {ok:true, snapshot} | {ok:false, reason}. Never returns a partial week.
 */
async function harvest({ prev = {}, nowMs = Date.now(), budgetMs = 40000, get = fetchLive } = {}) {
  const started = Date.now();
  const shouldStop = () => Date.now() - started > budgetMs;
  const week = scheduleMonday(nowMs);
  const needDirectory = !(prev.rooms || []).length || nowMs - (prev.directory_at || 0) > DIRECTORY_TTL_MS;

  let slots = prev.slots || [];
  try {
    const s = await get("/public/timetable/v1/slots/by/academic/year", { academic_year_id: "null" });
    if (Array.isArray(s.data) && s.data.length) slots = s.data;
  } catch (e) {
    // The very first call doubles as a reachability check.
    return { ok: false, reason: "upstream_unreachable", error: String(e.message || e) };
  }

  let rooms = (prev.rooms || []).map(normalizeRoom);
  let directoryDone = false;
  if (needDirectory) {
    const r = await crawl(get, "/public/timetable/v1/search/rooms", ROOM_QUERIES, shouldStop);
    if (r.list.length >= rooms.length * 0.8) rooms = r.list.map(normalizeRoom);
    directoryDone = r.complete;
  }
  if (!rooms.length) return { ok: false, reason: "no_rooms" };

  const targets = rooms.filter((r) => ["A", "B", "D"].includes(String(r.building).toUpperCase()) && (CLASSROOM_TYPES.has(r.type) || r.name === "A-210"));
  const events = {};
  let failed = 0;
  const fetchRoom = async (id, monday) => {
    const res = await get(EVENTS_PATH, { request_id: id, type: "ROOM", start_time: monday });
    return (Array.isArray(res.data) ? res.data : []).map(compactEvent).filter((e) => e.d && e.s);
  };
  await mapLimit(targets, 16, async (room) => {
    try {
      events[room.id] = await fetchRoom(room.id, week);
    } catch (_) {
      failed++;
      const old = prev.week_monday === week && prev.events && prev.events[room.id];
      if (old) events[room.id] = old; // same week: yesterday's copy beats a hole
    }
  }, shouldStop);
  const missing = targets.length - Object.keys(events).length;
  if (failed + missing > targets.length * MAX_FAILED_SHARE) {
    return { ok: false, reason: shouldStop() ? "out_of_time" : "too_many_failures", failed, missing, rooms: targets.length };
  }

  let verifiedEmpty = false;
  if (countEvents(events) === 0) {
    // Holidays look exactly like a broken API. Ask for a week that is known to
    // have classes: if it still has them, this week is genuinely empty.
    verifiedEmpty = await probeKnownWeek(prev, fetchRoom);
    if (!verifiedEmpty) return { ok: false, reason: "empty_unverified" };
  }

  let teachers = prev.teachers || [];
  if (needDirectory && !shouldStop()) {
    const t = await crawl(get, "/public/timetable/v1/search/teachers", TEACHER_QUERIES, shouldStop);
    // The search caps results per query, so merge with what we already know.
    const byId = new Map(teachers.map((x) => [String(x.id), x]));
    for (const x of t.list) byId.set(String(x.id), x);
    teachers = [...byId.values()];
    directoryDone = directoryDone && t.complete;
  }

  const students = (prev.students || []).slice();
  const known = new Set(students.map((s) => String(s.id).toLowerCase()));
  for (const list of Object.values(events)) {
    for (const e of list) {
      for (const g of String(e.g || "").split(/[\s",;]+/).filter((x) => x.length >= 3 && x.includes("-"))) {
        if (known.has(`grp:${g}`.toLowerCase())) continue;
        known.add(`grp:${g}`.toLowerCase());
        students.push({ id: `grp:${g}`, full_name: `Guruh ${g} (Группа ${g})`, group: g, is_group: true });
      }
    }
  }

  const snapshot = {
    updated_at: nowMs,
    directory_at: directoryDone ? nowMs : prev.directory_at || 1, // 1: "cloud format", retry the directory next time
    week_monday: week,
    verified_empty: verifiedEmpty,
    slots, rooms, teachers, students, events,
  };
  log.info("harvest.done", { week, rooms: targets.length, failed, events: countEvents(events), ms: Date.now() - started });
  return { ok: true, snapshot };
}

async function probeKnownWeek(prev, fetchRoom) {
  const ref = prev.reference || referenceOf(prev);
  if (!ref) return false;
  for (const id of ref.rooms) {
    try {
      if ((await fetchRoom(id, ref.week)).length) return true;
    } catch (_) {
      // try the next room
    }
  }
  return false;
}

module.exports = { harvest, normalizeRoom, compactEvent };
