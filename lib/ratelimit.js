"use strict";
// Per-instance sliding window. Not a global quota, but enough to stop a single
// client from flooding the database or the bot.
const hits = new Map();

function allow(key, limit, windowMs, nowMs = Date.now()) {
  const recent = (hits.get(key) || []).filter((t) => nowMs - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(nowMs);
  hits.delete(key); // re-insert to keep Map ordered by last use
  hits.set(key, recent);
  if (hits.size > 5000) hits.delete(hits.keys().next().value);
  return true;
}

const clientIp = (req) => String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "").split(",")[0].trim();

module.exports = { allow, clientIp, resetRateLimits: () => hits.clear() };
