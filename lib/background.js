"use strict";
const log = require("./log");

/**
 * Keep the serverless instance alive for `promise` after the response is sent.
 * Uses the request context that Vercel's runtime exposes (the same mechanism as
 * `waitUntil` from @vercel/functions). Returns false when unavailable, in which
 * case the caller has to await the work itself or skip it.
 */
function canRunInBackground() {
  const holder = globalThis[Symbol.for("@vercel/request-context")];
  const ctx = holder && typeof holder.get === "function" ? holder.get() : null;
  return ctx && typeof ctx.waitUntil === "function" ? ctx : null;
}

function runInBackground(name, fn) {
  const ctx = canRunInBackground();
  if (!ctx) return false;
  ctx.waitUntil(Promise.resolve().then(fn).catch((e) => log.error("background.failed", { name, error: e })));
  return true;
}

module.exports = { runInBackground };
