"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ADMIN, setup, initData, baseSnapshot } = require("./helpers");
const time = require("../../lib/time");
const text = require("../../lib/text");
const auth = require("../../lib/auth");
const telegram = require("../../lib/telegram");
const crowd = require("../../lib/crowd");
const tickets = require("../../lib/tickets");
const { buildScheduleIcs, fold } = require("../../lib/ics");
const { diffGrades } = require("../../lib/moodle");
const { esc, safeUrl } = require("../../lib/html");
const { isTgHtml } = require("../../lib/api/tg-html");
const { reconcileSnapshot } = require("../../lib/snapshot");
const { snapshotAnswer } = require("../../lib/upstream");
const { matchSpecials, mergeSpecials, scheduleMonday } = require("../../lib/schedule");
const { harvest } = require("../../lib/harvest");
const { allow } = require("../../lib/ratelimit");

test("time: Tashkent day differs from the UTC day in the evening", () => {
  const ms = Date.parse("2026-12-20T20:30:00Z"); // Monday 01:30 in Tashkent
  const c = time.clock(ms);
  assert.deepEqual([c.date, c.day, c.mins, c.monday], ["2026-12-21", 1, 90, "2026-12-21"]);
});

test("time: Sunday belongs to the week that is ending, schedules show the next one", () => {
  assert.equal(time.mondayOf("2026-12-20"), "2026-12-14");
  assert.equal(scheduleMonday(Date.parse("2026-12-20T08:00:00Z")), "2026-12-21");
  assert.equal(time.addDaysIso("2026-12-31", 1), "2027-01-01");
});

test("time: HEMIS timestamps are local midnight, not the previous UTC day", () => {
  assert.equal(time.unixToTashkentDate(Date.parse("2026-12-25T00:00:00+05:00") / 1000), "2026-12-25");
  assert.equal(time.unixToTashkentDate(null), "");
});

test("text: group codes match as whole tokens", () => {
  assert.equal(text.groupsOverlap('"1-1a-24","2-1a-24"', "grp:1-1a-24"), true);
  assert.equal(text.groupsOverlap("11-1a-24", "1-1a-24"), false);
  assert.equal(text.groupsOverlap("", ""), false);
});

test("text: names match across alphabets, initials and namesakes stay distinct", () => {
  assert.equal(text.personMatches("KARIMOV ALISHER BAXTIYOROVICH", "Каримов Алишер"), true);
  assert.equal(text.personMatches("YO‘LDOSHEV O‘KTAM", "yoldoshev oktam"), true);
  assert.equal(text.samePerson("KARIMOV ALISHER B.", "Karimov Alisher Baxtiyorovich"), true);
  assert.equal(text.samePerson("KARIMOV ALISHER", "KARIMOV JASUR"), false);
});

test("html: escaping and link allow-list", () => {
  assert.equal(esc('<img src=x onerror="a">&'), "&lt;img src=x onerror=&quot;a&quot;&gt;&amp;");
  assert.equal(safeUrl("javascript:alert(1)"), "");
  assert.equal(safeUrl("https://t.me/uwed/1"), "https://t.me/uwed/1");
  assert.equal(isTgHtml("<b>Hi</b> &amp; bye"), true);
  for (const bad of ["a < b", "<b>x", "<b><i>x</b></i>", "R&D", "<script>x</script>"]) assert.equal(isTgHtml(bad), false, bad);
});

test("auth: initData signature, age and missing token", () => {
  const user = { id: 42, first_name: "A" };
  assert.equal(auth.verifyInitData(initData(user)).id, 42);
  assert.equal(auth.verifyInitData(initData(user, { token: "other" })), null);
  assert.equal(auth.verifyInitData(initData(user, { ageSec: 8 * 86400 })), null);
  assert.equal(auth.verifyInitData(initData(user).replace("%22id%22%3A42", "%22id%22%3A43")), null);
  const token = process.env.UWED_HELPDESK_TOKEN;
  try {
    process.env.UWED_HELPDESK_TOKEN = "";
    assert.equal(auth.verifyInitData(initData(user, { token: "" })), null);
    assert.equal(auth.adminKey(), null);
    assert.equal(auth.isAdminRequest({ query: { key: "" }, headers: {} }), false);
  } finally {
    process.env.UWED_HELPDESK_TOKEN = token;
  }
});

test("auth: admin rights come from the numeric ID, not from a username", () => {
  const req = (user, o) => ({ query: {}, headers: { "x-tg-init-data": initData(user, o) } });
  assert.equal(auth.isAdminRequest(req({ id: ADMIN })), true);
  assert.equal(auth.isAdminRequest(req({ id: ADMIN }, { ageSec: 2 * 86400 })), false);
  assert.equal(auth.isAdminRequest(req({ id: 5, username: "bxdxbxy" })), false);
  assert.equal(auth.isAdminRequest({ query: { key: auth.adminKey() }, headers: {} }), true);
});

test("auth: an unsigned numeric ID is only a guest", () => {
  assert.equal(auth.identify({ query: {}, headers: {}, body: { user: { id: ADMIN } } }).user.id, "web_anon");
  assert.equal(auth.identify({ query: {}, headers: {}, body: { user: { id: "web_ab12cd" } } }).user.id, "web_ab12cd");
});

test("auth: launch token proves a user, expires, and never grants admin", () => {
  const t = auth.launchToken(ADMIN);
  assert.equal(auth.verifyLaunchToken(t).id, ADMIN);
  assert.equal(auth.verifyLaunchToken(t.replace(/^\d/, "7")), null);
  assert.equal(auth.verifyLaunchToken(t, Date.now() + 40 * 86400000), null);
  const req = { query: {}, headers: { "x-launch-token": t } };
  assert.deepEqual([auth.identify(req).verified, auth.isAdminRequest(req)], [true, false]);
});

test("auth: webhook origin", () => {
  const env = { ...process.env };
  try {
    process.env.VERCEL = "1";
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    assert.equal(auth.webhookTrust({ headers: { "x-real-ip": "149.154.167.220" } }), "verified");
    assert.equal(auth.webhookTrust({ headers: { "x-real-ip": "8.8.8.8" } }), "untrusted");
    process.env.TELEGRAM_WEBHOOK_SECRET = "s";
    assert.equal(auth.webhookTrust({ headers: { "x-real-ip": "149.154.167.220" } }), "forged");
    assert.equal(auth.webhookTrust({ headers: { "x-telegram-bot-api-secret-token": "s" } }), "verified");
  } finally {
    process.env = env;
  }
});

test("telegram: broken markup is resent as plain text", async () => {
  const w = setup({ telegramReply: (_m, p) => (p.parse_mode ? { ok: false, error_code: 400, description: "Bad Request: can't parse entities" } : { ok: true }) });
  assert.equal((await telegram.sendMessage(1, "a <b>b")).ok, true);
  assert.equal(w.sent[1].text, "a b");
});

test("telegram: long texts are split on line breaks", () => {
  const parts = telegram.splitText(Array.from({ length: 300 }, (_, i) => `line ${i} ${"x".repeat(30)}`).join("\n"));
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4096));
});

test("telegram: broadcast reports users who blocked the bot", async () => {
  setup({ telegramReply: (_m, p) => (p.chat_id === "2" ? { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" } : { ok: true }) });
  const r = await telegram.broadcast(["1", "2", "3"], "hi");
  assert.deepEqual([r.delivered, r.gone, r.not_attempted], [2, ["2"], []]);
});

test("crowd: confirmation, dispute and expiry", () => {
  const reps = {};
  const t0 = 1_000_000_000_000;
  crowd.applyReport(reps, { room: "a-101", status: "locked", uid: "1" }, t0);
  crowd.applyReport(reps, { room: "A-101", status: "locked", uid: "2" }, t0 + 60000);
  crowd.applyReport(reps, { room: "A-101", status: "locked", uid: "2" }, t0 + 60000);
  assert.equal(crowd.publicReports(reps, t0 + 60000)["A-101"].confirmations, 2);
  assert.equal("uid" in crowd.publicReports(reps, t0)["A-101"], false);
  crowd.applyReport(reps, { room: "A-101", status: "clear", uid: "3" }, t0 + 70000);
  assert.ok(reps["A-101"], "one stranger cannot erase a confirmed report");
  crowd.applyReport(reps, { room: "A-101", status: "clear", uid: "1" }, t0 + 80000);
  assert.equal(reps["A-101"], undefined);
  assert.equal(crowd.applyReport(reps, { room: "<img>", status: "locked", uid: "1" }), null);
  crowd.applyReport(reps, { room: "B-1", status: "open", uid: "1" }, t0);
  assert.deepEqual(crowd.publicReports(reps, t0 + 24 * 3600000), {});
});

test("crowd: endless confirmations cannot keep a report forever", () => {
  const reps = {};
  let t = 1_000_000_000_000;
  const start = t;
  for (let i = 0; i < 100; i++) {
    crowd.applyReport(reps, { room: "A-1", status: "open", uid: String(i) }, t);
    if (reps["A-1"].created_ms !== start) break;
    t += 10 * 60000;
  }
  assert.ok(t - start <= 3 * crowd.ttlOf("open") + 10 * 60000);
});

test("tickets: life cycle and analytics", () => {
  const db = { feedbacks: [{ id: "fb_1700000000000", uid: "9", message: "old" }] };
  const t0 = 1_800_000_000_000;
  const t = tickets.createTicket(db, { uid: 1, name: "A", rating: 4, category: "bug", message: "broken" }, t0);
  assert.equal(tickets.createTicket(db, { uid: 1, message: "  " }), null);
  assert.equal(tickets.findTicket(db, `#${tickets.shortId(t).toLowerCase()}`), t);
  tickets.addMessage(t, "admin", "fixed", t0 + 30 * 60000);
  assert.equal(t.status, "answered");
  tickets.addMessage(t, "user", "not yet", t0 + 40 * 60000);
  assert.equal(t.status, "in_progress");
  assert.equal(tickets.setStatus(t, "nope"), false);
  tickets.setStatus(t, "closed", t0 + 50 * 60000);
  const a = tickets.analytics(db, t0 + 60 * 60000);
  assert.deepEqual([a.total, a.open, a.by_status.closed, a.avg_rating, a.median_reply_mins], [2, 1, 1, 4, 30]);
  assert.equal(tickets.ticketsOf(db, 1).length, 1);
});

test("ics: correct slot times, Sunday exports the next week, valid folding", () => {
  const r = buildScheduleIcs({
    title: "X", period: "weekly", baseDateStr: "2026-12-20",
    events: [{ week_day: 1, slot_id: 7, title: "Халқаро ҳуқуқ; <b>, маъруза ".repeat(4), room_number: "A-101" }, { d: 1, s: 7, t: "dup" }],
    attendingEvents: [{ id: "e", date: "2026-12-22", time: "23:30", title: "T" }],
  });
  assert.equal(r.count, 2);
  assert.match(r.ics, /DTSTART;TZID=Asia\/Tashkent:20261221T172000/);
  assert.match(r.ics, /DTEND;TZID=Asia\/Tashkent:20261222T235900/);
  assert.match(r.ics, /DTSTAMP:\d{8}T\d{6}Z/);
  assert.ok(r.ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
  assert.match(r.summaryLines[0], /17:20–18:30.*&lt;b&gt;/);
  assert.equal(fold("x".repeat(80)).replace(/\r\n /g, ""), "x".repeat(80));
});

test("grades: duplicates by name are not reported as changes", () => {
  const g = [{ course: "Law", items: [{ name: "Quiz", score: "5" }, { name: "Quiz", score: "7" }] }];
  assert.deepEqual(diffGrades(g, g), []);
  const g2 = [{ course: "Law", items: [{ name: "Quiz", score: "5" }, { name: "Quiz", score: "9" }, { name: "Exam", score: "-" }] }];
  assert.deepEqual(diffGrades(g, g2), [{ course: "Law", item: "Quiz", prev: "7", next: "9" }]);
});

test("snapshot: bad or partial data never replaces good data", () => {
  const prev = baseSnapshot({ week_monday: "2026-12-14", events: { r1: Array.from({ length: 10 }, (_, i) => ({ d: 1, s: i })) } });
  assert.equal(reconcileSnapshot(null, prev).ok, false);
  assert.equal(reconcileSnapshot({ week_monday: "2026-12-21", events: {} }, prev).reason, "empty_timetable");
  assert.equal(reconcileSnapshot({ week_monday: "2026-12-14", events: { r1: [{ d: 1, s: 1 }] } }, prev).reason, "timetable_shrank");
  assert.equal(reconcileSnapshot({ week_monday: "2026-12-07", events: prev.events }, prev).reason, "older_week");
  const r = reconcileSnapshot({ week_monday: "2026-12-21", events: {}, verified_empty: true, rooms: [], teachers: [{ id: "x" }] }, prev);
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.rooms.length, prev.rooms.length);
  assert.deepEqual(r.snapshot.reference, { week: "2026-12-14", rooms: ["r1"] });
});

test("snapshot answers are marked as fallback and flag another week", () => {
  const snap = baseSnapshot();
  const q = (type, id, start_time = "2026-12-14") => snapshotAnswer(snap, "/events/list", { type, request_id: id, start_time });
  assert.equal(q("ROOM", "r1").data[0].title, "Law");
  assert.equal(q("TEACHER", "t1").data.length, 1);
  assert.equal(q("TEACHER", "t2").data.length, 0, "a namesake must not get the class");
  assert.equal(q("STUDENT", "grp:1-5a-26").data.length, 1);
  assert.deepEqual([q("ROOM", "r1", "2026-12-21").fallback, q("ROOM", "r1", "2026-12-21").stale_week], [true, true]);
  assert.equal(snapshotAnswer(snap, "/search/teachers", { search: "алишер" }).data[0].id, "t1");
});

test("exams replace the class in the same slot without mutating the input", () => {
  const events = [{ week_day: 1, slot_id: 1, title: "Law" }];
  const items = [
    { d: 1, s: 1, t: "Law exam", g: '"1-5a-26"', st: "FINAL", r: "A-101", tid: "t1" },
    { d: 2, s: 2, t: "Other", g: "11-5a-26", st: "FINAL", r: "B", tid: "t2" },
  ];
  const mine = matchSpecials(items, { type: "STUDENT", id: "grp:1-5a-26" });
  assert.equal(mine.length, 1);
  assert.equal(mergeSpecials(events, mine)[0].title, "Law exam");
  assert.equal(events[0].title, "Law");
  assert.equal(matchSpecials(items, { type: "TEACHER", id: "t2" }).length, 1);
});

test("harvest: complete week, outage, holidays", async () => {
  const prev = baseSnapshot({ directory_at: Date.parse("2026-12-15T00:00:00Z") });
  const nowMs = Date.parse("2026-12-15T06:00:00Z");
  const live = (events, { failRooms = false } = {}) => async (path, q) => {
    if (path.includes("slots")) return { data: prev.slots };
    if (path.includes("events")) {
      if (failRooms) throw new Error("502");
      return { data: events(q) };
    }
    return { data: [] };
  };
  const cls = { week_day: 1, slot_id: 2, title: "Law", groups: '"7-1a-26"', room_number: "A-101", instructor: null };
  const ok = await harvest({ prev, nowMs, get: live(() => [cls]) });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.snapshot.events.r1, [{ d: 1, s: 2, t: "Law", g: '"7-1a-26"', r: "A-101" }]);
  assert.ok(ok.snapshot.students.some((s) => s.id === "grp:7-1a-26"));

  assert.equal((await harvest({ prev, nowMs, get: live(() => [], { failRooms: true }) })).reason, "too_many_failures");
  assert.equal((await harvest({ prev, nowMs, get: async () => { throw new Error("down"); } })).reason, "upstream_unreachable");
  // Everything empty, including a week that is known to have had classes: broken API.
  assert.equal((await harvest({ prev, nowMs, get: live(() => []) })).reason, "empty_unverified");
  // Only the current week is empty: holidays.
  const later = Date.parse("2026-12-29T06:00:00Z");
  const h = await harvest({ prev: { ...prev, directory_at: later }, nowMs: later, get: live((q) => (q.start_time === "2026-12-14" ? [cls] : [])) });
  assert.deepEqual([h.ok, h.snapshot.verified_empty, h.snapshot.week_monday], [true, true, "2026-12-28"]);
});

test("rate limit: sliding window", () => {
  const key = `k${Math.random()}`;
  assert.deepEqual([1, 2, 3].map(() => allow(key, 2, 1000, 5000)), [true, true, false]);
  assert.equal(allow(key, 2, 1000, 6500), true);
});
