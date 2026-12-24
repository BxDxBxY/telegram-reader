"use strict";
// Shared fakes: no test may touch the network.
const crypto = require("node:crypto");
const { createMemoryStorage } = require("../../lib/storage/memory");
const { setStorage } = require("../../lib/storage");
const { resetDbCache, DB_FILE, _setCoalesceMs } = require("../../lib/db");
const { resetSnapshotCache, SNAPSHOT_FILE } = require("../../lib/snapshot");
const { clearUpstreamCache, _setHttp: setUpstreamHttp } = require("../../lib/upstream");
const { _clearWeeks } = require("../../lib/schedule");
const telegram = require("../../lib/telegram");
const { resetRateLimits } = require("../../lib/ratelimit");
const { SLOTS } = require("../../lib/time");

process.env.UWED_HELPDESK_TOKEN = "123456:TEST-TOKEN";
process.env.LOG_LEVEL = process.env.LOG_LEVEL || "silent";
_setCoalesceMs(20);
const ADMIN = 6906730753;

const httpReply = (status, body) => ({ status, headers: {}, body: Buffer.from(JSON.stringify(body)), json: () => body });

const slots = SLOTS.map((s) => ({ id: s.id, name: `${s.id}`, start_time: s.start, end_time: s.end }));
const baseSnapshot = (over = {}) => ({
  updated_at: 1, week_monday: "2026-12-14", slots,
  rooms: [{ id: "r1", name: "A-101", number: "101", type: "PRACTICE", building: "A", floor: 1 }, { id: "r2", name: "B-202", number: "202", type: "LECTURE", building: "B", floor: 2 }],
  teachers: [{ id: "t1", full_name: "KARIMOV ALISHER BAKHTIYOROVICH" }, { id: "t2", full_name: "KARIMOV JASUR" }],
  students: [{ id: "grp:1-5a-26", full_name: "Guruh 1-5a-26", group: "1-5a-26", is_group: true }],
  events: { r1: [{ d: 1, s: 1, t: "Law", i: "KARIMOV ALISHER", tid: "t1", r: "A-101", g: "1-5a-26" }], r2: [] },
  ...over,
});

/** Fresh world: memory storage, recorded Telegram calls, failing upstream. */
function setup({ db = {}, snapshot = baseSnapshot(), upstream = null, telegramReply = null } = {}) {
  const storage = createMemoryStorage({ [DB_FILE]: JSON.stringify(db), ...(snapshot ? { [SNAPSHOT_FILE]: JSON.stringify(snapshot) } : {}) });
  setStorage(storage);
  resetDbCache();
  resetSnapshotCache();
  clearUpstreamCache();
  _clearWeeks();
  resetRateLimits();
  setUpstreamHttp(async (url) => {
    if (!upstream) throw new Error("network disabled in tests");
    return upstream(new URL(url));
  });
  const sent = [];
  telegram._setHttp(async (url, { body }) => {
    const method = url.split("/").pop();
    const payload = Buffer.isBuffer(body) ? { raw: body.toString() } : JSON.parse(body);
    sent.push({ method, ...payload });
    return httpReply(200, (telegramReply && telegramReply(method, payload)) || { ok: true, result: { message_id: sent.length } });
  });
  return { storage, sent, stored: () => JSON.parse(storage.docs.get(DB_FILE).value), snapshot: () => JSON.parse(storage.docs.get(SNAPSHOT_FILE).value) };
}

function initData(user, { token = process.env.UWED_HELPDESK_TOKEN, ageSec = 10 } = {}) {
  const p = new URLSearchParams({ user: JSON.stringify(user), auth_date: String(Math.floor(Date.now() / 1000) - ageSec) });
  const check = [...p.keys()].sort().map((k) => `${k}=${p.get(k)}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  p.set("hash", crypto.createHmac("sha256", secret).update(check).digest("hex"));
  return p.toString();
}

/** Call a serverless handler and return { status, json, headers }. */
async function invoke(handler, { method = "GET", query = {}, body, headers = {}, user } = {}) {
  const out = { status: 200, headers: {}, json: null, body: null };
  const res = {
    headersSent: false,
    setHeader(k, v) { out.headers[k.toLowerCase()] = v; return res; },
    status(c) { out.status = c; return res; },
    json(o) { out.json = JSON.parse(JSON.stringify(o)); return res; },
    send(b) { out.body = b; return res; },
    end(b) { out.body = b; return res; },
  };
  await handler({ method, query, body, headers: { ...(user ? { "x-tg-init-data": initData(user) } : {}), ...headers } }, res);
  return out;
}

module.exports = { ADMIN, setup, initData, invoke, baseSnapshot, httpReply, slots };
