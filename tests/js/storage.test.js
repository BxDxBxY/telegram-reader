"use strict";
process.env.LOG_LEVEL = "silent";
const test = require("node:test");
const assert = require("node:assert/strict");
const { merge3 } = require("../../lib/storage/merge");
const { createMemoryStorage } = require("../../lib/storage/memory");
const { createGistStorage } = require("../../lib/storage/gist");
const { createRedisStorage } = require("../../lib/storage/redis");
const { setStorage } = require("../../lib/storage");
const db = require("../../lib/db");

const reply = (status, body, headers = {}) => ({
  status, headers, body: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
  json() { return JSON.parse(this.body.toString()); },
});
const stored = (s) => JSON.parse(s.docs.get(db.DB_FILE).value);

test("merge3 combines independent changes and sums counters", () => {
  const base = { users: { 1: { a: 1 } }, counters: { rooms: { A: 5 } }, subscriptions: {} };
  const theirs = { users: { 1: { a: 1 }, 2: {} }, counters: { rooms: { A: 7 } }, subscriptions: { 9: { t: 1 } } };
  const mine = { users: { 1: { a: 2 } }, counters: { rooms: { A: 6, B: 1 } }, subscriptions: {} };
  assert.deepEqual(merge3(base, theirs, mine), {
    users: { 1: { a: 2 }, 2: {} }, counters: { rooms: { A: 8, B: 1 } }, subscriptions: { 9: { t: 1 } },
  });
});

test("merge3 honours deletions made on either side", () => {
  const base = { moodle_users: { 1: { t: "x" }, 2: { t: "y" } } };
  assert.deepEqual(merge3(base, { moodle_users: { 1: { t: "x" } } }, { moodle_users: { 2: { t: "y" } } }), { moodle_users: {} });
});

test("merge3 merges record lists by id and keeps ordering", () => {
  const base = { feedbacks: [{ id: 1, status: "new" }, { id: 2, status: "new" }] };
  const theirs = { feedbacks: [{ id: 3 }, { id: 1, status: "new" }, { id: 2, status: "closed" }] };
  const mine = { feedbacks: [{ id: 4 }, { id: 1, status: "open" }] };
  // 2 was removed by us, 1 edited by us, 3 added remotely, 4 added by us
  assert.deepEqual(merge3(base, theirs, mine), { feedbacks: [{ id: 4 }, { id: 3 }, { id: 1, status: "open" }] });
});

test("merge3 never merges plain value arrays element-wise", () => {
  const m = merge3({ cached_events: [1] }, { cached_events: [2] }, { cached_events: [3] });
  assert.deepEqual(m.cached_events, [3]);
});

test("merge3 ignores prototype-polluting keys", () => {
  const evil = JSON.parse('{"counters":{"searches":{"__proto__":{"polluted":1}}}}');
  merge3({}, { counters: { searches: {} } }, evil);
  assert.equal({}.polluted, undefined);
});

test("saveDb preserves a write made by another instance after our read", async () => {
  const mem = createMemoryStorage({ [db.DB_FILE]: JSON.stringify({ users: {}, custom_field: 1 }) });
  setStorage(mem);
  db.resetDbCache();
  const mine = await db.loadDb(true);
  // another instance saves a subscription while we are still working
  const other = stored(mem);
  other.subscriptions = { 7: { uid: "7" } };
  await mem.write(db.DB_FILE, JSON.stringify(other), 1);

  mine.users["1"] = { id: "1" };
  assert.equal((await db.saveDb(mine, true)).ok, true);
  const s = stored(mem);
  assert.deepEqual([s.subscriptions, s.users, s.custom_field], [{ 7: { uid: "7" } }, { 1: { id: "1" } }, 1]);
  assert.equal("_loaded" in s, false);
});

test("parallel saves in one instance do not lose changes", async () => {
  const mem = createMemoryStorage();
  setStorage(mem);
  db.resetDbCache();
  await Promise.all(Array.from({ length: 12 }, (_, i) => db.updateDb((d) => {
    d.users[i] = { id: i };
    d.counters.actions.open = (d.counters.actions.open || 0) + 1;
  })));
  assert.equal(Object.keys(stored(mem).users).length, 12);
  assert.equal(stored(mem).counters.actions.open, 12);
});

test("a database that could not be read is never written", async () => {
  let writes = 0;
  setStorage({ read: async () => ({ ok: false, error: "down" }), write: async () => { writes++; return { ok: true }; } });
  db.resetDbCache();
  const d = await db.loadDb(true);
  d.users.x = {};
  assert.equal((await db.saveDb(d, true)).ok, false);
  assert.equal(writes, 0);
});

test("corrupt remote content is never overwritten", async () => {
  const mem = createMemoryStorage({ [db.DB_FILE]: '{"users":{}}' });
  setStorage(mem);
  db.resetDbCache();
  const d = await db.loadDb(true);
  mem.docs.set(db.DB_FILE, { value: '{"users":{"1":', version: 1 });
  d.users.x = {};
  assert.equal((await db.saveDb(d, true)).ok, false);
  assert.equal(mem.docs.get(db.DB_FILE).value, '{"users":{"1":');
});

test("failed write keeps changes for the next save", async () => {
  const mem = createMemoryStorage();
  let fail = true;
  setStorage({ ...mem, write: (...a) => (fail ? Promise.resolve({ ok: false, error: "500" }) : mem.write(...a)) });
  db.resetDbCache();
  const d = await db.loadDb(true);
  d.users.x = { id: "x" };
  assert.equal((await db.saveDb(d, true)).ok, false);
  fail = false;
  assert.equal((await db.saveDb(d, true)).ok, true);
  assert.deepEqual(stored(mem).users, { x: { id: "x" } });
});

test("encryption at rest: round trip, rotation and wrong key", async () => {
  const mem = createMemoryStorage({ [db.DB_FILE]: JSON.stringify({ users: { 1: { phone: "998901112233" } } }) });
  setStorage(mem);
  process.env.DB_ENCRYPTION_KEY = "k1";
  try {
    db.resetDbCache();
    await db.updateDb((d) => { d.users["2"] = {}; });
    assert.doesNotMatch(mem.docs.get(db.DB_FILE).value, /998901112233/);
    process.env.DB_ENCRYPTION_KEY = "k2";
    db.resetDbCache();
    assert.equal((await db.loadDb(true))._loaded, false);
    process.env.DB_ENCRYPTION_KEY_PREVIOUS = "k1";
    db.resetDbCache();
    assert.equal((await db.loadDb(true)).users["1"].phone, "998901112233");
  } finally {
    delete process.env.DB_ENCRYPTION_KEY;
    delete process.env.DB_ENCRYPTION_KEY_PREVIOUS;
  }
});

test("gist: follows raw_url for truncated files and revalidates with ETag", async () => {
  const calls = [];
  const http = async (url, opts) => {
    calls.push([url, opts.headers["If-None-Match"]]);
    if (url === "raw") return reply(200, '{"big":true}');
    if (opts.headers["If-None-Match"]) return { status: 304, headers: {}, body: Buffer.alloc(0) };
    return reply(200, { files: { f: { content: '{"bi', truncated: true, raw_url: "raw" } } }, { etag: "W/1" });
  };
  const g = createGistStorage({ id: "i", token: "t", http });
  assert.equal((await g.read("f")).value, '{"big":true}');
  assert.equal((await g.read("f")).value, '{"big":true}');
  assert.equal(calls.length, 3);
  assert.equal(calls[2][1], "W/1");
  assert.deepEqual(await g.read("missing"), { ok: true, value: null, version: null });
});

test("gist: HTTP errors are reported as unknown, not empty", async () => {
  const g = createGistStorage({ id: "i", token: "t", http: async () => reply(502, "bad gateway") });
  assert.equal((await g.read("f")).ok, false);
  assert.equal((await g.write("f", "x")).ok, false);
});

function fakeUpstash() {
  const kv = new Map();
  const http = async (_url, { body }) => {
    const [cmd, ...a] = JSON.parse(body);
    if (cmd === "MGET") return reply(200, { result: a.map((k) => kv.get(k) ?? null) });
    const [, , key, vkey, version, value] = a; // EVAL script 2 key vkey version value
    if ((kv.get(vkey) || "0") !== version) return reply(200, { result: 0 });
    kv.set(key, value).set(vkey, String(Number(version) + 1));
    return reply(200, { result: 1 });
  };
  return { kv, http };
}

test("redis: compare-and-set, compression, and seeding from the old backend", async () => {
  const { kv, http } = fakeUpstash();
  const seed = createMemoryStorage({ doc: '{"old":1}' });
  const r = createRedisStorage({ url: "u", token: "t", seed, http });
  const first = await r.read("doc");
  assert.equal(first.value, '{"old":1}');
  const big = JSON.stringify({ s: "x".repeat(200_000) });
  assert.equal((await r.write("doc", big, first.version)).ok, true);
  assert.ok(kv.get("uwed:doc").length < 5000);
  assert.equal((await r.write("doc", "{}", first.version)).conflict, true);
  assert.equal((await r.read("doc")).value, big);
});
