"use strict";
// Client for manage.uwed.uz with caching, request de-duplication and a chain of
// fallbacks: live -> stale cache -> campus relay -> stored snapshot.
// Snapshot answers carry `fallback: true` so callers can tell "the university
// says there are no classes" from "the university did not answer".
const { request } = require("./http");
const { UWED_HOST } = require("./config");
const { loadDb } = require("./db");
const { loadSnapshot } = require("./snapshot");
const { norm, personMatches, samePerson, groupTokens, groupsOverlap } = require("./text");
const { mondayOf } = require("./time");
const log = require("./log");

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 800;
const cache = new Map(); // key -> { ts, data }
const inflight = new Map();
let http = request;

const cleanLang = (lang) => (["uz", "ru", "en"].includes(String(lang || "").toLowerCase()) ? String(lang).toLowerCase() : "uz");

function putCache(key, data) {
  cache.delete(key);
  cache.set(key, { ts: Date.now(), data });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

/** One uncached call. Throws unless the university returned a successful payload. */
async function fetchLive(path, query = {}, lang = "uz", { host = UWED_HOST, timeoutMs = 9500 } = {}) {
  const l = cleanLang(lang);
  const qs = new URLSearchParams({ ...query, locale: l }).toString();
  // manage.uwed.uz's firewall rejects some paths with a single slash after /api.
  const prefix = host === UWED_HOST ? "/api/" : "/api";
  const res = await http(`https://${host}${prefix}${path}?${qs}`, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "application/json, text/plain, */*",
      "Accept-Language": l,
      "x-locale": l,
      locale: l,
      Referer: `https://${host}/`,
    },
    timeoutMs,
  });
  if (res.status >= 400) throw new Error(`${host} HTTP ${res.status}`);
  const data = res.json();
  if (!data || typeof data !== "object" || data.success === false || data.error) throw new Error(`${host}: unsuccessful response`);
  return data;
}

async function fetchViaRelay(path, query, lang) {
  const db = await loadDb();
  const base = String(db.campus_relay_url || "").trim();
  if (!/^https?:\/\//.test(base)) return null;
  const secret = process.env.UWED_RELAY_SECRET || "";
  const u = new URL(path, base);
  u.search = new URLSearchParams({ ...query, locale: cleanLang(lang) }).toString();
  const res = await http(u, { headers: secret ? { "X-Relay-Secret": secret } : {}, timeoutMs: 7000 });
  if (res.status >= 400) return null;
  const data = res.json();
  return data && data.success !== false ? data : null;
}

async function uwedGet(path, query = {}, lang = "uz", opts = {}) {
  const key = `${opts.host || ""}|${cleanLang(lang)}|${path}|${JSON.stringify(query)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data;
  if (inflight.has(key)) return inflight.get(key);

  const p = (async () => {
    try {
      const data = await fetchLive(path, query, lang, opts);
      putCache(key, data);
      return data;
    } catch (err) {
      if (hit) return { ...hit.data, stale: true };
      if (!opts.host) {
        const relayed = await fetchViaRelay(path, query, lang).catch(() => null);
        if (relayed) {
          putCache(key, relayed);
          return relayed;
        }
      }
      log.warn("upstream.fallback", { path, error: err });
      if (opts.host) return { success: true, data: [], fallback: true };
      return snapshotAnswer(await loadSnapshot(), path, query);
    }
  })();
  inflight.set(key, p);
  try {
    return await p;
  } finally {
    inflight.delete(key);
  }
}

/** Snapshot event (compact keys) -> the shape of the live API. */
const toLiveEvent = (e) => ({
  week_day: e.d,
  slot_id: e.s,
  title: e.t,
  instructor: e.i,
  teacher_id: e.tid || "",
  room_number: e.r,
  groups: e.g,
  type: e.ty || "PRACTICE",
  study_type: e.st || "ACADEMIC",
  lesson_name: e.ln || "",
  lesson_format: e.lf || "",
});

const snapEvents = (snap) => Object.values((snap && snap.events) || {}).flat();

/** Answer an API call from the stored snapshot. Pure. */
function snapshotAnswer(snap, path, query = {}) {
  const reply = (data, extra = {}) => ({ success: true, data, fallback: true, ...extra });
  const q = String(query.search || "").trim();

  if (path.includes("/slots")) return reply(snap.slots || []);
  if (path.includes("/search/teachers")) {
    return reply((snap.teachers || []).filter((t) => personMatches(t.full_name, q)).slice(0, 25));
  }
  if (path.includes("/search/rooms")) {
    const compact = norm(q).replace(/ /g, "");
    return reply((snap.rooms || []).filter((r) => norm(r.name).replace(/ /g, "").includes(compact)));
  }
  if (path.includes("/student/search")) {
    const lower = q.toLowerCase();
    return reply(
      (snap.students || [])
        .filter((s) => personMatches(s.full_name, q) || String(s.group || s.group_name || "").toLowerCase().includes(lower))
        .slice(0, 25)
    );
  }
  if (path.includes("/events")) {
    const id = String(query.request_id || "");
    const type = String(query.type || "ROOM").toUpperCase();
    // Classes stored for another week are only an estimate of this week.
    const extra = { stale_week: Boolean(query.start_time && snap.week_monday && snap.week_monday !== mondayOf(query.start_time)) };
    if (type === "ROOM") return reply(((snap.events && snap.events[id]) || []).map(toLiveEvent), extra);
    if (type === "TEACHER") {
      const t = (snap.teachers || []).find((x) => x.id === id);
      return reply(
        snapEvents(snap).filter((e) => (e.tid ? e.tid === id : Boolean(t && samePerson(e.i, t.full_name)))).map(toLiveEvent),
        extra
      );
    }
    let group = id;
    if (!/^grp[:_]/.test(id)) {
      const st = (snap.students || []).find((s) => s.id === id || s.student_id === id);
      group = st ? st.group || st.group_name || "" : id;
    }
    return reply(groupTokens(group).length ? snapEvents(snap).filter((e) => groupsOverlap(e.g, group)).map(toLiveEvent) : [], extra);
  }
  return reply([]);
}

function clearUpstreamCache() {
  cache.clear();
  inflight.clear();
}

module.exports = { uwedGet, fetchLive, snapshotAnswer, toLiveEvent, clearUpstreamCache, _setHttp: (fn) => { http = fn || request; } };
