"use strict";
// Storage contract, implemented by every backend:
//   read(name)                    -> { ok, value: string|null, version } | { ok: false, error }
//   write(name, content, version) -> { ok: true } | { ok: false, conflict?, error? }
// `ok: false` on read means "unknown", never "empty": callers must not write then.
const log = require("../log");
const { createGistStorage } = require("./gist");
const { createRedisStorage } = require("./redis");
const { createMemoryStorage } = require("./memory");

let current = null;

function fromEnv(env = process.env) {
  const gist = createGistStorage({
    id: env.TELEMETRY_GIST_ID || "0ac71f17bd0397a3e9062bba32bbb825",
    token: env.TELEMETRY_GH_TOKEN || "",
  });
  const backend = String(env.STORAGE_BACKEND || "gist").toLowerCase();
  if (backend === "memory") return createMemoryStorage();
  if (backend === "redis") {
    const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
    const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
    if (url && token) return createRedisStorage({ url, token, seed: gist });
    log.error("storage.misconfigured", { backend, hint: "set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN" });
  }
  return gist;
}

function getStorage() {
  if (!current) current = fromEnv();
  return current;
}

/** Test hook: replace the backend (null re-reads the environment). */
function setStorage(storage) {
  current = storage;
}

module.exports = { getStorage, setStorage, fromEnv };
