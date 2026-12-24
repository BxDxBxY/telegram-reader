"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, invoke, baseSnapshot, httpReply } = require("./helpers");
const handler = require("../../api/uwed");
const { buildProfile } = require("../../lib/profile");
const { searchAll } = require("../../lib/search");
const { clock } = require("../../lib/time");
const hemis = require("../../lib/hemis");
const moodle = require("../../lib/moodle");
const { getSchedule } = require("../../lib/schedule");

const get = (query, o = {}) => invoke(handler, { query, ...o });
const post = (action, body, o = {}) => invoke(handler, { method: "POST", query: { action }, body, ...o });
const live = (data) => httpReply(200, { success: true, data });

test("batch_room_events: a live empty answer is not replaced by an old snapshot", async () => {
  setup({ upstream: () => live([]) });
  const r = await get({ action: "batch_room_events", ids: "r1", date: "2026-12-21" });
  assert.deepEqual([r.json.events.r1, r.json.live], [[], true]);
  assert.match(r.headers["cache-control"], /s-maxage/);
});

test("batch_room_events: an outage uses the snapshot and is not cached", async () => {
  setup();
  const r = await get({ action: "batch_room_events", ids: "r1", date: "2026-12-14" });
  assert.deepEqual([r.json.events.r1[0].t, r.json.partial, r.headers["cache-control"]], ["Law", true, "no-store"]);
});

test("identical concurrent requests hit the university once; answers are cached", async () => {
  let calls = 0;
  setup({ upstream: () => { calls++; return live([]); } });
  await Promise.all([1, 2, 3].map(() => get({ action: "batch_room_events", ids: "r1", date: "2026-12-14" })));
  await get({ action: "batch_room_events", ids: "r1", date: "2026-12-16" }); // same week
  assert.equal(calls, 1);
});

test("exams are merged into a group's schedule and never pollute the cache", async () => {
  const cls = { week_day: 1, slot_id: 1, title: "Law", groups: "1-5a-26" };
  const exam = { week_day: 1, slot_id: 1, title: "Law exam", groups: '"1-5a-26"', study_type: "FINAL", room_number: "A-101" };
  setup({ upstream: (u) => live(u.searchParams.get("type") === "ROOM" ? (u.searchParams.get("request_id") === "r1" ? [exam] : []) : [cls]) });
  const args = { type: "STUDENT", id: "grp:1-5a-26", week: "2026-12-14" };
  assert.equal((await getSchedule(args)).data[0].title, "Law exam");
  assert.equal(cls.title, "Law");
  assert.equal((await getSchedule(args)).data.length, 1);
});

test("errors are not cached and unknown actions are rejected", async () => {
  setup();
  const bad = await get({ action: "constructor" });
  assert.deepEqual([bad.status, bad.headers["cache-control"]], [400, "no-store"]);
  assert.equal((await get({ action: "slots" }, { headers: { "user-agent": "python-requests" } })).status, 403);
});

test("teacher profile: load, windows, current and next class", () => {
  const ev = (d, s, over = {}) => ({ week_day: d, slot_id: s, title: "Law", room_number: "A-101", groups: "1-5a-26", ...over });
  const p = buildProfile([ev(1, 1), ev(1, 3), ev(1, 3), ev(2, 2, { groups: '"2-1a-25"' })], "2026-12-14", clock(Date.parse("2026-12-14T08:45:00+05:00")));
  assert.deepEqual([p.classes, p.active_days, p.load, p.groups], [3, 2, "light", ["1-5a-26", "2-1a-25"]]);
  assert.deepEqual([p.now.slot, p.next.slot, p.windows.map((w) => w.slot)], [1, 3, [2]]);
  const sunday = buildProfile([ev(1, 1)], "2026-12-21", clock(Date.parse("2026-12-20T12:00:00+05:00")));
  assert.deepEqual([sunday.now, sunday.next.date], [null, "2026-12-21"]);
});

test("global search: every entity, ranking, typing in another alphabet", async () => {
  const snap = baseSnapshot();
  const events = [{ id: "e1", title_ru: "Дебаты по праву", location: "A-101" }];
  const r = searchAll("a-101", { snap, events });
  assert.deepEqual([r.rooms[0].id, r.events[0].id, r.teachers.length], ["r1", "e1", 0]);
  assert.equal(searchAll("каримов жасур", { snap }).teachers[0].id, "t2");
  assert.equal(searchAll("1-5a", { snap }).groups[0].name, "1-5a-26");
  assert.equal(searchAll("1", { snap }).rooms.length, 0);

  setup({ db: { lost_found: [{ id: "l1", uid: "7", title: "Karimov kitobi", kind: "lost", created_ms: Date.now() }] }, upstream: () => live([{ id: "s1", full_name: "KARIMOVA ANNA", group: "3-1a-24" }]) });
  const api = await get({ action: "search", q: "karimov" });
  assert.deepEqual([api.json.results.teachers.length, api.json.results.students[0].id, api.json.results.lost_found[0].id], [2, "s1", "l1"]);
  assert.doesNotMatch(JSON.stringify(api.json.results.lost_found), /"uid"/);
});

test("lost & found survives restarts; only the author can close a post", async () => {
  const w = setup();
  const user = { id: 7 };
  assert.equal((await post("lostfound", { kind: "found", title: "Keys" })).json.error, "identity_required");
  const r = await post("lostfound", { kind: "found", title: "Keys", contact: "@ann\"onclick" }, { user });
  assert.deepEqual([r.json.items[0].mine, r.json.items[0].contact, r.json.items[0].uid], [true, "annonclick", undefined]);
  assert.equal(w.stored().lost_found[0].uid, "7");
  const { id } = r.json.items[0];
  assert.equal((await post("lostfound", { resolve: id }, { user: { id: 8 } })).json.ok, false);
  assert.equal((await post("lostfound", { resolve: id }, { user })).json.items.length, 0);
});

test("moodle_send_file only delivers to the signed-in user and only from Moodle", async () => {
  const w = setup();
  const fileurl = "https://moodle.uwed.uz/pluginfile.php/1/x.pdf";
  assert.equal((await post("moodle_send_file", { chat_id: "7", fileurl })).json.ok, false);
  for (const bad of ["https://moodle.uwed.uz.evil.com/x", "https://moodle.uwed.uz@evil.com/x", "https://moodle.uwed.uz:8080/x", "x"]) {
    assert.equal((await post("moodle_send_file", { fileurl: bad }, { user: { id: 7 } })).json.error, "invalid_params", bad);
  }
  assert.equal(w.sent.length, 0);
});

test("hemis: dates in Tashkent, attendance split, expired session", async () => {
  const midnight = Date.parse("2026-12-25T00:00:00+05:00") / 1000;
  assert.equal(hemis.mapExam({ examDate: midnight }).date, "2026-12-25");
  const a = hemis.mapAttendance([{ absent_on: 2, absent_off: 0 }, { absent_on: 0, absent_off: 4 }, { explicable: true, hours: 2 }]);
  assert.deepEqual([a.total_hours, a.excused_hours, a.unexcused_hours], [8, 4, 4]);
  assert.equal(hemis.mapSubject({ overallScore: { grade: 40, max_ball: 50 } }).score, 80);
  assert.equal(hemis.mapSubject({ overallScore: { grade: 0, max_ball: 100 } }).score, "", "no grade yet is not a failed subject");
  hemis._setHttp(async () => httpReply(401, {}));
  assert.equal((await post("hemis_refresh", { token: "t" })).json.error, "expired");
  hemis._setHttp(async () => { throw new Error("down"); });
  assert.equal((await post("hemis_refresh", { token: "t" })).json.error, "unreachable");
  hemis._setHttp(null);
});

test("moodle: wrong password, outage, and partial data", async () => {
  setup();
  moodle._setHttp(async () => httpReply(200, { errorcode: "invalidlogin" }));
  assert.equal((await post("moodle_login", { login: "a", password: "b" })).json.error, "bad_login");
  moodle._setHttp(async () => { throw new Error("down"); });
  assert.equal((await post("moodle_login", { login: "a", password: "b" })).json.error, "unreachable");
  moodle._setHttp(async (_u, { body }) => {
    const fn = new URLSearchParams(body).get("wsfunction");
    return httpReply(200, fn === "core_webservice_get_site_info" ? { userid: 1, fullname: "Ann" } : { exception: "x" });
  });
  const r = await post("moodle_data", { token: "t" });
  assert.deepEqual([r.json.ok, r.json.partial, r.json.courses], [true, true, []]);
  moodle._setHttp(null);
});

test("a group's timetable comes from the room feeds of the asked week", async () => {
  const asked = [];
  const upstream = (url) => {
    const q = url.searchParams;
    asked.push(q.get("request_id"));
    if (q.get("start_time") !== "2027-01-18" || q.get("request_id") !== "r2") return live([]);
    return live([
      { week_day: 2, slot_id: 3, title: "Economy", room_number: "B-202", groups: '"1-5a-26","1-6a-26"', study_type: "ACADEMIC" },
      { week_day: 3, slot_id: 1, title: "Other", room_number: "B-202", groups: "11-5a-26", study_type: "ACADEMIC" },
      { week_day: 4, slot_id: 1, title: "Law exam", room_number: "B-202", groups: "1-5a-26", study_type: "FINAL" },
    ]);
  };
  setup({ upstream });
  const next = await getSchedule({ type: "STUDENT", id: "grp:1-5a-26", week: "2027-01-18" });
  assert.deepEqual([next.data.map((e) => e.title), next.fallback], [["Economy", "Law exam"], undefined]);
  assert.ok(!asked.some((id) => /^grp/.test(id)), "the university does not know group IDs");
  const empty = await getSchedule({ type: "STUDENT", id: "grp:1-5a-26", week: "2026-12-21" });
  assert.deepEqual([empty.data, empty.fallback], [[], undefined], "no classes is an answer, not a reason to show another week");
});

test("an outage: groups use the stored week, and the scan gives up early", async () => {
  let calls = 0;
  const rooms = Array.from({ length: 200 }, (_, i) => ({ id: `r${i + 1}`, name: `A-${i}` }));
  setup({ snapshot: baseSnapshot({ rooms }), upstream: () => { calls++; throw new Error("down"); } });
  const s = await getSchedule({ type: "STUDENT", id: "grp:1-5a-26", week: "2026-12-21" });
  assert.deepEqual([s.data.length, s.fallback, s.stale_week], [1, true, true]);
  assert.ok(calls < 60, `${calls} calls to a server that is down`);
});
