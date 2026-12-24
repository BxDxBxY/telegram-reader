"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ADMIN, setup, invoke, baseSnapshot, slots } = require("./helpers");
const handler = require("../../api/telemetry");
const { adminKey, launchToken } = require("../../lib/auth");

const db0 = () => ({
  users: { 7: { id: "7", first_name: "Ann" }, 8: { id: "8", blocked: true } },
  subscriptions: { 7: { uid: "7", target_id: "grp:1", title: "1", cached_events: [] } },
  moodle_users: { 7: { token: "secret-token", username: "ann" } },
});
const post = (body, o = {}) => invoke(handler, { method: "POST", body, ...o });
const state = (o) => invoke(handler, { query: { action: "public_state", ...(o.query || {}) }, ...o, ...(o.query ? { query: { action: "public_state", ...o.query } } : {}) });

test("public_state gives personal data only to its verified owner", async () => {
  setup({ db: db0() });
  const mine = await state({ user: { id: 7 } });
  assert.equal(mine.json.my_subscription.title, "1");
  assert.equal(mine.json.my_moodle.username, "ann");
  assert.doesNotMatch(JSON.stringify(mine.json), /secret-token/);
  assert.equal(mine.headers["cache-control"], "no-store");
  const stranger = await state({ query: { uid: "7" } });
  assert.deepEqual([stranger.json.my_subscription, stranger.json.my_moodle.connected, stranger.json.is_admin], [null, false, false]);
  assert.equal((await state({ query: { uid: String(ADMIN) } })).json.is_admin, false);
  assert.equal((await state({ headers: { "x-launch-token": launchToken(7) } })).json.my_subscription.title, "1");
  assert.equal((await state({ user: { id: 8 } })).json.is_blocked, true);
});

test("unsigned requests cannot change someone's data or message them", async () => {
  const w = setup({ db: db0() });
  const user = { id: 7 };
  await post({ user, action: "sync_moodle", moodle: { token: "evil" } });
  await post({ user, action: "x", subscription: { target_id: "none", remove: true } });
  await post({ user, action: "x", moodle: { disconnect: true } });
  await post({ user, action: "toggle_event_attendance", event_attendance: { id: "1", title: "spam" } });
  await post({ user, action: "send_schedule_to_bot", events: [{ week_day: 1, slot_id: 1 }] });
  await post({ user: { id: ADMIN }, action: "x", campus_event: { title: "fake" } });
  const s = w.stored();
  assert.equal(s.moodle_users[7].token, "secret-token");
  assert.ok(s.subscriptions[7]);
  assert.ok(!s.campus_events.some((e) => e.title_ru === "fake"));
  assert.equal(w.sent.length, 0);
});

test("admin API is hidden from everyone else", async () => {
  setup({ db: db0() });
  for (const query of [{}, { action: "get_relay_url" }, { action: "check_sync_request" }]) {
    assert.equal((await invoke(handler, { query, user: { id: 7, username: "bxdxbxy" } })).status, 404);
  }
  for (const action of ["admin_send_message", "relay_sync", "sync_snapshot", "admin_ticket_reply"]) assert.equal((await post({ action, snapshot: {} })).status, 404, action);
  assert.equal((await invoke(handler, { query: { key: adminKey() } })).json.summary.total_users, 2);
  assert.equal((await invoke(handler, { user: { id: ADMIN } })).status, 200);
});

test("feedback becomes a ticket, the admin answers, the user sees and replies", async () => {
  const w = setup({ db: db0() });
  const user = { id: 7, first_name: "Ann", language_code: "en" };
  const r = await post({ action: "submit_feedback", feedback: { message: "Map <b>broken", rating: 3, category: "bug" } }, { user });
  assert.equal(r.json.ticket.status, "new");
  assert.equal(w.sent[0].chat_id, String(ADMIN));
  assert.match(w.sent[0].text, /Map &lt;b&gt;broken/);
  const a = await post({ action: "admin_ticket_reply", ticket_id: r.json.ticket.id, text: "Fixed" }, { headers: { "x-admin-key": adminKey() } });
  assert.equal(a.json.delivered, true);
  assert.equal(w.sent[1].chat_id, "7");
  const mine = await invoke(handler, { query: { action: "my_tickets" }, user });
  assert.deepEqual([mine.json.tickets[0].status, mine.json.tickets[0].messages[0].text], ["answered", "Fixed"]);
  assert.equal((await post({ action: "ticket_reply", ticket_id: r.json.ticket.id, text: "x" }, { user: { id: 9 } })).status, 404);
  assert.equal((await post({ action: "ticket_reply", ticket_id: r.json.ticket.id, text: "Thanks" }, { user })).json.tickets[0].status, "in_progress");
});

test("batched events are recorded with one write", async () => {
  const w = setup({ db: db0() });
  let writes = 0;
  const write = w.storage.write;
  w.storage.write = (...a) => { writes++; return write(...a); };
  await post({ batch: [{ action: "open_room", detail: "A-101" }, { action: "open_room", detail: "A-101" }, { action: "navigate_tab", detail: "home" }] }, { user: { id: 7 } });
  assert.equal(writes, 1);
  assert.deepEqual([w.stored().counters.rooms["A-101"], w.stored().users[7].actions_count], [2, 3]);
});

test("changing the pinned profile drops the previous timetable", async () => {
  const d = db0();
  d.subscriptions[7].cached_events = [{ d: 1, s: 1, t: "Old" }];
  const w = setup({ db: d });
  await post({ action: "pin", subscription: { target_id: "grp:2", title: "2" } }, { user: { id: 7 } });
  assert.deepEqual([w.stored().subscriptions[7].target_id, w.stored().subscriptions[7].cached_events], ["grp:2", []]);
});

test("sync_snapshot refuses an empty timetable and keeps the stored one", async () => {
  const w = setup({ db: db0() });
  const headers = { "x-admin-key": adminKey() };
  const bad = await post({ action: "sync_snapshot", snapshot: { week_monday: "2026-12-21", slots, rooms: [], events: {} } }, { headers });
  assert.deepEqual([bad.status, bad.json.error], [422, "empty_timetable"]);
  assert.equal(w.snapshot().events.r1.length, 1);
  const good = await post({ action: "sync_snapshot", snapshot: baseSnapshot({ week_monday: "2026-12-21" }) }, { headers });
  assert.equal(good.json.persisted, true);
  assert.equal(w.stored().campus_snapshot_meta.week_monday, "2026-12-21");
});

test("cron: lease prevents overlapping runs, strangers cannot force", async () => {
  const w = setup({ db: db0() });
  const cron = (o = {}) => invoke(handler, { query: { action: "cron_alerts", ...(o.force ? { force: "1" } : {}) }, ...o });
  const [a, b] = await Promise.all([cron(), cron()]);
  assert.equal([a, b].filter((x) => x.json.skipped).length, 1);
  assert.equal((await cron({ force: true })).json.skipped, true);
  assert.ok(w.stored().jobs.alerts.last_success > 0);
  const forced = await cron({ force: true, headers: { "x-admin-key": adminKey() } });
  assert.equal(forced.json.jobs.alerts.skipped, undefined);
});

test("write bursts from one client are limited", async () => {
  setup({ db: db0() });
  const r = [];
  for (let i = 0; i < 14; i++) r.push((await post({ action: "report", room_report: { room: "A-101", status: "open" } }, { user: { id: 55 } })).status);
  assert.deepEqual([r[0], r.at(-1)], [200, 429]);
});
