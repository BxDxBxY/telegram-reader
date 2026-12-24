"use strict";
// Crowd-sourced live status of rooms. A report expires on its own; other people
// confirming it prolong its life and raise its credibility.
const { tashkentStamp } = require("./time");

const MIN = 60 * 1000;
// Students come and go; a locked door usually stays locked for longer.
const TTL_MS = { open: 90 * MIN, busy_students: 60 * MIN, locked: 150 * MIN };
const DEFAULT_TTL_MS = 90 * MIN;
const MAX_LIFE_FACTOR = 3; // confirmations cannot keep a report alive forever

const ttlOf = (status) => TTL_MS[status] || DEFAULT_TTL_MS;

/** Apply a report to `reports` in place. Returns the stored report or null. */
function applyReport(reports, { room, status, note = "", uid, by = "Student" }, nowMs = Date.now()) {
  const name = String(room || "").trim().toUpperCase().slice(0, 32);
  const st = String(status || "").trim().toLowerCase().slice(0, 24);
  if (!name || !/^[\p{L}\p{N}][\p{L}\p{N} _./-]*$/u.test(name) || !/^[a-z_]+$/.test(st)) return null;
  const cur = reports[name];

  if (st === "clear") {
    // The author withdraws a report at once; a single passer-by only disputes
    // it, so one person cannot erase what several have confirmed.
    if (!cur) return null;
    const others = (cur.confirmed_by || []).filter((x) => x !== uid);
    if (cur.uid === uid || !others.length) delete reports[name];
    else reports[name] = { ...cur, confirmed_by: others.slice(0, -1) };
    return null;
  }

  if (cur && cur.status === st && cur.expires_at > nowMs) {
    const confirmed = cur.uid === uid || (cur.confirmed_by || []).includes(uid) ? cur.confirmed_by || [] : [...(cur.confirmed_by || []), uid].slice(-20);
    const created = cur.created_ms || cur.updated_ms || nowMs;
    reports[name] = {
      ...cur,
      note: String(note || cur.note || "").slice(0, 120),
      confirmed_by: confirmed,
      created_ms: created,
      updated_ms: nowMs,
      ts: tashkentStamp(nowMs),
      expires_at: Math.max(cur.expires_at, Math.min(nowMs + ttlOf(st), created + ttlOf(st) * MAX_LIFE_FACTOR)),
    };
  } else {
    reports[name] = {
      room: name, status: st, note: String(note || "").slice(0, 120), uid, by: String(by).slice(0, 60),
      confirmed_by: [], created_ms: nowMs, updated_ms: nowMs, ts: tashkentStamp(nowMs), expires_at: nowMs + ttlOf(st),
    };
  }
  return reports[name];
}

/** What everyone may see: no author identity, only the number of confirmations. */
function publicReports(reports, nowMs = Date.now(), viewerUid = "") {
  const out = {};
  for (const [name, r] of Object.entries(reports || {})) {
    if (!r || !(r.expires_at > nowMs)) continue;
    out[name] = {
      room: r.room, status: r.status, note: r.note || "", ts: r.ts,
      updated_ms: r.updated_ms, expires_at: r.expires_at, confirmations: (r.confirmed_by || []).length + 1,
      ...(viewerUid && (r.uid === viewerUid || (r.confirmed_by || []).includes(viewerUid)) ? { mine: true } : {}),
    };
  }
  return out;
}

module.exports = { applyReport, publicReports, ttlOf };
