"use strict";
// The application database: one JSON document (users, subscriptions, tickets…)
// kept in a pluggable storage backend (lib/storage).
//
//   const db = await loadDb();      // cached for a few seconds, true = force
//   db.users[id].x = 1;             // mutate freely
//   const { ok } = await saveDb(db);// merged with concurrent changes
const { getStorage } = require("./storage");
const { merge3 } = require("./storage/merge");
const { encode, decode } = require("./storage/codec");
const { getDefaultCampusEvents } = require("./default-events");
const { sleep } = require("./http");
const log = require("./log");

const DB_FILE = "telemetry_db.json";
const CACHE_MS = 8000;
let coalesceMs = 1200;

let memCache = null;
let lastFetchTs = 0;
let pendingSave = null; // { promise, db }
let queue = Promise.resolve(); // serialises writes inside this instance
// The state each in-memory document was loaded from; the diff against it is
// what we are allowed to write.
const baseOf = new WeakMap();

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);

function cleanExpiredRoomReports(reports, nowMs = Date.now()) {
  const out = {};
  for (const [room, info] of Object.entries(obj(reports))) {
    if (info && info.expires_at > nowMs) out[room] = info;
  }
  return out;
}

/** Fill in missing collections while preserving every unknown field. */
function normalizeDb(parsed) {
  const p = obj(parsed);
  const counters = obj(p.counters);
  return {
    ...p,
    maintenance_mode: p.maintenance_mode === true, // fail open: only an explicit admin action locks the bot
    users: obj(p.users),
    counters: {
      ...counters,
      rooms: obj(counters.rooms),
      searches: obj(counters.searches),
      blocks: obj(counters.blocks),
      actions: obj(counters.actions),
      teachers: obj(counters.teachers),
      students: obj(counters.students),
    },
    feedbacks: arr(p.feedbacks),
    events: arr(p.events),
    room_reports: cleanExpiredRoomReports(p.room_reports),
    subscriptions: obj(p.subscriptions),
    moodle_users: obj(p.moodle_users),
    hemis_users: obj(p.hemis_users),
    lost_found: arr(p.lost_found),
    campus_events: arr(p.campus_events).length ? p.campus_events : getDefaultCampusEvents(),
    tracked_channels: arr(p.tracked_channels).length ? p.tracked_channels : ["uwed_official"],
    channel_posts: arr(p.channel_posts),
    last_channel_sync_ms: p.last_channel_sync_ms || 0,
  };
}

// `_loaded` is runtime-only and must never reach the storage.
const serialize = (db) => JSON.stringify(db, (k, v) => (k === "_loaded" ? undefined : v));

function track(db) {
  baseOf.set(db, serialize(db));
  return db;
}

function parseRemote(value) {
  const db = normalizeDb(JSON.parse(decode(value)));
  db._loaded = true;
  return db;
}

async function loadDb(force = false) {
  if (!force && memCache && Date.now() - lastFetchTs < CACHE_MS) {
    return memCache;
  }
  // A single transient failure must not make us fall back to an empty DB.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(300 * attempt);
    const res = await getStorage().read(DB_FILE);
    if (!res.ok) continue;
    try {
      // `value === null`: storage is reachable and the document does not exist
      // yet, so starting from an empty one is safe.
      const fresh = track(res.value === null ? { ...normalizeDb({}), _loaded: true } : parseRemote(res.value));
      memCache = fresh;
      lastFetchTs = Date.now();
      return fresh;
    } catch (e) {
      log.error("db.unreadable", { error: e });
      break;
    }
  }
  // Unknown state: serve the last good copy, or an empty read-only one.
  if (!memCache) memCache = { ...normalizeDb({}), _loaded: false };
  return memCache;
}

async function persist(db) {
  const storage = getStorage();
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await sleep(60 * attempt + Math.random() * 120);
    const remote = await storage.read(DB_FILE);
    if (!remote.ok) return { ok: false, error: remote.error };

    let theirs;
    try {
      theirs = remote.value === null ? {} : JSON.parse(serialize(parseRemote(remote.value)));
    } catch (e) {
      log.error("db.unreadable", { error: e }); // never overwrite what we cannot read
      return { ok: false, error: "unreadable" };
    }
    const mineStr = serialize(db);
    const baseStr = baseOf.get(db) || "{}";
    if (mineStr === baseStr) return { ok: true, unchanged: true };

    const merged = merge3(JSON.parse(baseStr), theirs, JSON.parse(mineStr));
    const res = await storage.write(DB_FILE, encode(JSON.stringify(merged)), remote.version);
    if (res.conflict) continue;
    if (!res.ok) return res; // base is untouched, so the next save retries these changes

    baseOf.set(db, mineStr);
    // Expose the merged state to later readers, including anything another
    // request changed on the shared object while we were writing.
    const next = track(Object.assign(normalizeDb(merged), { _loaded: true }));
    const now = JSON.parse(serialize(db));
    memCache = normalizeDb(merge3(JSON.parse(mineStr), JSON.parse(serialize(next)), now));
    memCache._loaded = true;
    baseOf.set(memCache, baseOf.get(next));
    lastFetchTs = Date.now();
    return { ok: true };
  }
  log.error("db.write_conflict", { attempts: 5 });
  return { ok: false, error: "conflict" };
}

function enqueue(db) {
  const run = queue.then(() => persist(db));
  queue = run.catch(() => {});
  return run;
}

/**
 * Persist changes made to a document returned by loadDb().
 * `immediate=false` waits briefly so a burst of requests shares one write; the
 * returned promise must still be awaited (a serverless instance may be frozen
 * as soon as the response is sent).
 */
function saveDb(db, immediate = false) {
  if (!db || db._loaded === false) {
    log.warn("db.save_skipped", { reason: "database was never loaded" });
    return Promise.resolve({ ok: false, error: "not_loaded" });
  }
  if (immediate) return enqueue(db);
  if (pendingSave && pendingSave.db === db) return pendingSave.promise;
  const entry = { db };
  entry.promise = sleep(coalesceMs).then(() => {
    if (pendingSave === entry) pendingSave = null;
    return enqueue(db);
  });
  pendingSave = entry;
  return entry.promise;
}

/** Load fresh, apply `fn(db)`, save. Returns { db, result, ok }. */
async function updateDb(fn) {
  const db = await loadDb(true);
  const result = await fn(db);
  const { ok } = await saveDb(db, true);
  return { db, result, ok };
}

/** Test hook. */
function resetDbCache() {
  memCache = null;
  lastFetchTs = 0;
  pendingSave = null;
  queue = Promise.resolve();
}

module.exports = { loadDb, saveDb, updateDb, normalizeDb, cleanExpiredRoomReports, resetDbCache, DB_FILE, _setCoalesceMs: (ms) => { coalesceMs = ms; } };
