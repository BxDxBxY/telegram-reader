"use strict";
// Upstash-compatible Redis REST backend (also what Vercel's Redis/KV
// integrations expose). Writes are compare-and-set, so concurrent instances
// cannot overwrite each other. `seed` is the previous backend: documents that
// do not exist in Redis yet are read from there, which makes migration a matter
// of switching STORAGE_BACKEND.
const zlib = require("zlib");
const { request } = require("../http");
const log = require("../log");

const CAS = `local v = redis.call('GET', KEYS[2]) or '0'
if v ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
redis.call('SET', KEYS[2], tostring(tonumber(v) + 1))
return 1`;

const pack = (s) => (s.length > 100_000 ? "gz:" + zlib.gzipSync(s).toString("base64") : s);
const unpack = (s) => (s.startsWith("gz:") ? zlib.gunzipSync(Buffer.from(s.slice(3), "base64")).toString("utf-8") : s);

function createRedisStorage({ url, token, prefix = "uwed:", seed = null, http = request } = {}) {
  async function command(...args) {
    const res = await http(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      timeoutMs: 8000,
    });
    const body = res.json();
    if (res.status !== 200 || !body || body.error) {
      throw new Error(`Redis ${args[0]} failed: ${(body && body.error) || `HTTP ${res.status}`}`);
    }
    return body.result;
  }

  return {
    kind: "redis",
    atomic: true,

    async read(name) {
      try {
        const [value, version] = await command("MGET", prefix + name, `${prefix}${name}:v`);
        if (value === null || value === undefined) {
          if (!seed) return { ok: true, value: null, version: "0" };
          const old = await seed.read(name);
          return old.ok ? { ...old, version: "0" } : old;
        }
        return { ok: true, value: unpack(value), version: String(version || "0") };
      } catch (e) {
        log.warn("storage.read_failed", { backend: "redis", name, error: e });
        return { ok: false, error: String(e.message || e) };
      }
    },

    async write(name, content, version = "0") {
      try {
        const res = await command("EVAL", CAS, 2, prefix + name, `${prefix}${name}:v`, version, pack(content));
        return Number(res) === 1 ? { ok: true } : { ok: false, conflict: true };
      } catch (e) {
        log.error("storage.write_failed", { backend: "redis", name, bytes: content.length, error: e });
        return { ok: false, error: String(e.message || e) };
      }
    },
  };
}

module.exports = { createRedisStorage };
