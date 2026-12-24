"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./helpers");
const { planAlerts, dispatchAlerts, buildDigest, classesOn } = require("../../lib/alerts");
const { normalizeDb } = require("../../lib/db");
const { clock } = require("../../lib/time");
const { T } = require("../../lib/alerts-i18n");

setup();
const at = (iso) => clock(Date.parse(`${iso}+05:00`));
const MON = "2026-12-14";
const sub = (over = {}) => ({
  uid: "1", chat_id: "1", kind: "STUDENT", target_id: "grp:1-5a-26", title: "1-5a-26", notify: true, cached_week: MON,
  cached_events: [{ d: 1, s: 1, t: "Law <1>", r: "A-101", i: "Karimov" }, { d: 1, s: 4, t: "Econ", r: "B-202" }], ...over,
});
const world = (over = {}) => normalizeDb({ users: { 1: { id: "1", preferred_lang: "en" } }, subscriptions: { 1: sub() }, ...over });
const kinds = (plan) => plan.map((p) => p.kind);
async function run(db, clk, opts) {
  const plan = planAlerts(db, clk, opts);
  await dispatchAlerts(db, plan, { send: async () => ({ ok: true }), save: async () => {} });
  return plan;
}

test("class reminder: sent once inside the window, even by a late scheduler", async () => {
  const db = world({ moodle_users: { 1: { morning_digest: false } } });
  assert.deepEqual(kinds(planAlerts(db, at(`${MON}T08:00:00`))), []);
  const first = await run(db, at(`${MON}T08:21:00`)); // 9 minutes before: the old ±8 min window missed this
  assert.deepEqual(kinds(first), ["class"]);
  assert.match(first[0].text, /in 9 min/);
  assert.match(first[0].text, /Law &lt;1&gt;/);
  assert.deepEqual(kinds(await run(db, at(`${MON}T08:26:00`))), []);
  assert.deepEqual(kinds(planAlerts(db, at(`${MON}T08:31:00`))), [], "never after the class has started");
});

test("no class reminders from a timetable that is weeks old", () => {
  assert.equal(classesOn(sub(), "2026-12-21", "2026-12-21").length, 2, "one week old is still a fair guess");
  assert.equal(classesOn(sub(), "2026-12-28", "2026-12-28").length, 0);
  assert.equal(classesOn(sub({ cached_events: [{ d: 1, s: 1, t: "Final", st: "FINAL" }] }), "2026-12-21", "2026-12-21").length, 0);
});

test("digest: catches up when the scheduler is late, once a day, not on Sunday", async () => {
  const db = world();
  assert.deepEqual(kinds(planAlerts(db, at(`${MON}T07:44:00`))), []);
  const plan = await run(db, at(`${MON}T09:50:00`));
  assert.deepEqual(kinds(plan), ["digest"]);
  assert.match(plan[0].text, /Free windows: 09:40–12:45/);
  assert.deepEqual(kinds(await run(db, at(`${MON}T10:00:00`))), []);
  assert.deepEqual(kinds(planAlerts(world(), at(`${MON}T11:30:00`))), [], "too late to be a morning digest");
  assert.deepEqual(kinds(planAlerts(world(), at("2026-12-20T08:00:00"))), []);
});

test("digest unites classes, deadlines, exams and events", () => {
  const clk = at(`${MON}T07:45:00`);
  const db = world({
    moodle_users: { 1: { token: "t", deadlines: [{ id: 1, name: "Essay", course: "Law", time: clk.nowSec + 86400 }] } },
    hemis_users: { 1: { exams: [{ subject: "History", date: "2026-12-15", time: "09:00", room: "C-1" }] } },
  });
  db.users[1].attending_events = [{ id: "e", title: "Debate", date: MON, time: "16:00", location: "Hall" }];
  const { text } = buildDigest(db, "1", clk);
  for (const part of ["Classes", "Upcoming exams", "15.12 09:00", "Deadlines", "15.12 07:45", "Events today", "Debate"]) assert.ok(text.includes(part), part);
});

test("deadlines: one message per stage", async () => {
  const clk = at(`${MON}T13:00:00`);
  const db = world({ subscriptions: {}, moodle_users: { 1: { token: "t", chat_id: "1", deadlines: [{ id: 1, name: "Essay", time: clk.nowSec + 40 * 3600 }] } } });
  const later = (h) => clock(clk.nowMs + h * 3600000);
  assert.equal((await run(db, clk)).length, 1);
  assert.equal((await run(db, later(1))).length, 0);
  assert.equal((await run(db, later(17))).length, 0, "06:00: a day-ahead reminder waits for the morning");
  assert.equal((await run(db, later(18))).length, 1);
  assert.equal((await run(db, later(38))).length, 1, "03:00: two hours left cannot wait");
  assert.equal((await run(db, later(39))).length, 0);
  assert.equal((await run(db, later(41))).length, 0);
});

test("grades: first sync is a baseline, then only changes", async () => {
  const clk = at(`${MON}T13:00:00`);
  const db = world({ subscriptions: {}, moodle_users: { 1: { token: "t", chat_id: "1", grades: [{ course: "Law", items: [{ name: "Quiz", score: "5" }] }] } } });
  assert.equal((await run(db, clk)).length, 0);
  db.moodle_users[1].grades[0].items[0].score = "8";
  const plan = await run(db, clk);
  assert.match(plan[0].text, /<code>8<\/code> \(was 5\)/);
  assert.equal((await run(db, clk)).length, 0);
});

test("exam in both HEMIS and the timetable produces one reminder", () => {
  const db = world({ hemis_users: { 1: { exams: [{ subject: "Law", date: "2026-12-15", time: "09:00" }] } }, moodle_users: { 1: { morning_digest: false } } });
  const specials = { week: MON, items: [{ d: 2, s: 1, t: "Law", g: "1-5a-26", st: "FINAL", r: "A-101" }] };
  assert.deepEqual(kinds(planAlerts(db, at(`${MON}T14:00:00`), { specials })), ["exam"]);
});

test("failed deliveries are retried; users who blocked the bot are not", async () => {
  const db = world({ moodle_users: { 1: { morning_digest: false } } });
  const clk = at(`${MON}T08:20:00`);
  const send = (r) => dispatchAlerts(db, planAlerts(db, clk), { send: async () => r, save: async () => {}, isGone: (x) => x.error_code === 403 });
  assert.equal((await send({ ok: false, error_code: 500 })).failed, 1);
  assert.equal((await send({ ok: false, error_code: 403 })).gone, 1);
  assert.equal(planAlerts(db, clk).length, 0);
});

test("progress is saved after every batch", async () => {
  const subs = {};
  for (let i = 1; i <= 45; i++) subs[i] = sub({ uid: String(i), chat_id: String(i) });
  const db = world({ subscriptions: subs });
  let saves = 0;
  await dispatchAlerts(db, planAlerts(db, at(`${MON}T08:20:00`)).filter((p) => p.kind === "class"), { send: async () => ({ ok: true }), save: async () => { saves++; } });
  assert.equal(saves, 3);
});

test("alert texts exist in every language", () => {
  const keys = Object.keys(T.ru).sort();
  for (const l of ["uz", "en"]) assert.deepEqual(Object.keys(T[l]).sort(), keys, l);
});

test("sending stops when the record of sent messages cannot be saved", async () => {
  const plan = Array.from({ length: 50 }, (_, i) => ({ uid: String(i), chatId: String(i), kind: "class", text: "x", commit() {} }));
  let sent = 0;
  let saves = 0;
  const go = (results) => dispatchAlerts(world(), plan, { batchSize: 10, send: async () => { sent++; return { ok: true }; }, save: async () => ({ ok: results[saves++] ?? true }) });
  assert.equal((await go([false, false])).save_failed, true);
  assert.deepEqual([sent, saves], [10, 2], "one batch, two attempts to save");
  sent = saves = 0;
  assert.equal((await go([false, true])).sent, 50, "a single failed write is retried");
});
