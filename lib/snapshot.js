"use strict";
// The campus snapshot: rooms, teachers, groups and one week of room timetables.
// Used for instant loading and as a fallback when manage.uwed.uz is down.
const { getStorage } = require("./storage");
const { updateDb } = require("./db");
const { mondayOf } = require("./time");
const log = require("./log");

const SNAPSHOT_FILE = "campus_snapshot.json";
const CACHE_MS = 60000;

let mem = null;
let memRaw = null;
let memTs = 0;

const isUsable = (s) => Boolean(s && Array.isArray(s.rooms) && s.rooms.length && Array.isArray(s.slots) && s.slots.length);
const countEvents = (events) => Object.values(events || {}).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);

/** A week and its busiest rooms, i.e. a query that is known to return classes. */
function referenceOf(snap) {
  const busy = Object.entries((snap && snap.events) || {})
    .filter(([, l]) => Array.isArray(l) && l.length)
    .sort((a, b) => b[1].length - a[1].length);
  if (!busy.length || !/^\d{4}-\d{2}-\d{2}$/.test(String(snap.week_monday || ""))) return null;
  return { week: snap.week_monday, rooms: busy.slice(0, 4).map(([id]) => id) };
}

function bundledSnapshot() {
  return require("../public/snapshot.json");
}

async function loadSnapshot(force = false) {
  if (!force && mem && Date.now() - memTs < CACHE_MS) return mem;
  const res = await getStorage().read(SNAPSHOT_FILE);
  if (res.ok && res.value) {
    if (res.value === memRaw) {
      memTs = Date.now();
      return mem;
    }
    try {
      const parsed = JSON.parse(res.value);
      if (isUsable(parsed)) {
        mem = parsed;
        memRaw = res.value;
        memTs = Date.now();
        return mem;
      }
      log.warn("snapshot.unusable", { rooms: (parsed.rooms || []).length, slots: (parsed.slots || []).length });
    } catch (e) {
      log.error("snapshot.corrupt", { error: e });
    }
  }
  if (!mem) mem = bundledSnapshot();
  memTs = Date.now();
  return mem;
}

/**
 * Decide what to store when a new snapshot arrives. Pure.
 * Never lets a partial or broken harvest replace good data:
 *  - missing directories (rooms, teachers…) are taken from the previous snapshot;
 *  - an empty timetable is accepted only when the sender has verified that the
 *    university really has no classes that week (`verified_empty`);
 *  - a sudden collapse of the same week's timetable is rejected.
 */
function reconcileSnapshot(next, prev, nowMs = Date.now()) {
  if (!next || typeof next !== "object" || Array.isArray(next)) return { ok: false, reason: "not_an_object" };
  const p = prev || {};
  const list = (v) => (Array.isArray(v) ? v : []);
  // A directory that shrank by more than half means the crawl was cut short.
  const keep = (a, b) => (list(a).length >= list(b).length * 0.5 && list(a).length ? list(a) : list(b));

  const events = next.events && typeof next.events === "object" && !Array.isArray(next.events) ? next.events : {};
  const week = /^\d{4}-\d{2}-\d{2}$/.test(String(next.week_monday || "")) ? next.week_monday : mondayOf();
  const total = countEvents(events);
  const prevTotal = countEvents(p.events);

  if (total === 0 && prevTotal > 0 && !next.verified_empty) return { ok: false, reason: "empty_timetable" };
  if (p.week_monday === week && total < prevTotal * 0.4 && !next.verified_empty) {
    return { ok: false, reason: "timetable_shrank", total, previous: prevTotal };
  }
  if (p.week_monday && week < p.week_monday) return { ok: false, reason: "older_week" };

  const snapshot = {
    updated_at: Number(next.updated_at) > 0 ? Math.min(Number(next.updated_at), nowMs) : nowMs,
    directory_at: Number(next.directory_at) || p.directory_at || 0,
    source: String(next.source || "unknown").slice(0, 60),
    week_monday: week,
    verified_empty: Boolean(next.verified_empty && total === 0),
    // Last week known to have classes; lets the harvester tell holidays from outages.
    reference: total > 0 ? referenceOf({ week_monday: week, events }) : p.reference || referenceOf(p),
    slots: keep(next.slots, p.slots),
    rooms: keep(next.rooms, p.rooms),
    teachers: keep(next.teachers, p.teachers),
    students: keep(next.students, p.students),
    events,
  };
  return isUsable(snapshot) ? { ok: true, snapshot } : { ok: false, reason: "no_rooms_or_slots" };
}

function snapshotMeta(s) {
  return {
    updated_at: s.updated_at,
    source: s.source,
    week_monday: s.week_monday,
    verified_empty: Boolean(s.verified_empty),
    slots_count: s.slots.length,
    rooms_count: s.rooms.length,
    teachers_count: s.teachers.length,
    students_count: (s.students || []).length,
    events_count: countEvents(s.events),
  };
}

async function saveSnapshot(next, source, { force = false } = {}) {
  const storage = getStorage();
  const cur = await storage.read(SNAPSHOT_FILE);
  if (!cur.ok) return { ok: false, reason: "storage_unavailable" };
  let prev = null;
  try {
    prev = cur.value ? JSON.parse(cur.value) : null;
  } catch (e) {
    log.error("snapshot.corrupt", { error: e }); // replace it: a corrupt snapshot has no value
  }
  const candidate = { ...next, source };
  const r = reconcileSnapshot(force ? { ...candidate, verified_empty: true } : candidate, prev);
  if (!r.ok) {
    log.warn("snapshot.rejected", { source, reason: r.reason, total: r.total, previous: r.previous });
    return r;
  }
  const raw = JSON.stringify(r.snapshot);
  const w = await storage.write(SNAPSHOT_FILE, raw, cur.version);
  if (!w.ok) return { ok: false, reason: w.conflict ? "conflict" : "write_failed" };
  mem = r.snapshot;
  memRaw = raw;
  memTs = Date.now();
  const meta = snapshotMeta(r.snapshot);
  await updateDb((db) => {
    db.campus_snapshot_meta = meta;
    db.pending_sync_request = null;
  });
  log.info("snapshot.saved", meta);
  return { ok: true, snapshot: r.snapshot, meta };
}

function resetSnapshotCache() {
  mem = null;
  memRaw = null;
  memTs = 0;
}

module.exports = { loadSnapshot, saveSnapshot, reconcileSnapshot, snapshotMeta, countEvents, referenceOf, isUsable, resetSnapshotCache, SNAPSHOT_FILE };
