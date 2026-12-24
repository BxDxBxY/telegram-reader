"use strict";
const https = require("https");
const http = require("http");

// Shared keep-alive agent: the harvester and specials scan make 100+ calls to
// the same host, and a TLS handshake per call dominated their run time.
const agent = new https.Agent({ keepAlive: true, maxSockets: 32 });

/**
 * One HTTP(S) request with a hard deadline. Resolves to
 * { status, headers, body: Buffer, json() }; rejects on network error/timeout.
 */
function request(url, { method = "GET", headers = {}, body = null, timeoutMs = 8000, maxBytes = 25e6 } = {}) {
  return new Promise((resolve, reject) => {
    const u = url instanceof URL ? url : new URL(url);
    const isHttps = u.protocol === "https:";
    const payload = body === null || Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf-8");
    const h = { ...headers };
    if (payload) h["Content-Length"] = payload.length;

    let settled = false;
    const done = (fn, arg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(arg);
    };
    const req = (isHttps ? https : http).request(u, { method, headers: h, agent: isHttps ? agent : undefined }, (res) => {
      const chunks = [];
      let size = 0;
      res.on("data", (c) => {
        size += c.length;
        if (size > maxBytes) req.destroy(new Error(`Response from ${u.hostname} is too large`));
        else chunks.push(c);
      });
      res.on("error", (e) => done(reject, e));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        done(resolve, {
          status: res.statusCode,
          headers: res.headers,
          body: buf,
          json() {
            const raw = buf.toString("utf-8").trim();
            return raw ? JSON.parse(raw) : null;
          },
        });
      });
    });
    // A wall-clock deadline: the socket `timeout` option only measures idle time.
    const timer = setTimeout(() => req.destroy(new Error(`Timeout after ${timeoutMs}ms: ${u.hostname}`)), timeoutMs);
    req.on("error", (e) => done(reject, e));
    if (payload) req.write(payload);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run `worker` over `items` with bounded concurrency; stops early when `shouldStop()` is true. */
async function mapLimit(items, limit, worker, shouldStop = () => false) {
  const out = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length && !shouldStop()) {
      const i = next++;
      out[i] = await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

module.exports = { request, sleep, mapLimit };
