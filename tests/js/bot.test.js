"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ADMIN, setup, invoke, httpReply } = require("./helpers");
const webhook = require("../../api/webhook");
const { parse } = require("../../lib/bot/handler");
const rooms = require("../../lib/bot/rooms");
const { clock, tashkentToMs } = require("../../lib/time");
const { verifyLaunchToken } = require("../../lib/auth");
const moodle = require("../../lib/moodle");

let updateId = 1;
const ANN = { id: 7, first_name: "Ann <b>", language_code: "ru" };
const post = (update, headers) => invoke(webhook, { method: "POST", body: { update_id: updateId++, ...update }, headers });
const say = (text, from = ANN, extra = {}) => post({ message: { message_id: 50, from, chat: { id: from.id, type: "private" }, text, ...extra } });
const press = (data, from = ANN, message = {}) => post({ callback_query: { id: "cb", from, data, message: { message_id: 9, chat: { id: from.id, type: "private" }, ...message } } });
const texts = (w) => w.sent.filter((s) => s.text).map((s) => s.text).join("\n---\n");

/** Telegram refuses unknown tags, unbalanced tags and callbacks over 64 bytes. */
function assertValid(w) {
  for (const s of w.sent) {
    if (s.parse_mode === "HTML") {
      const stack = [];
      for (const [, close, tag] of s.text.matchAll(/<(\/?)([a-z]+)[^>]*>/g)) {
        assert.match(tag, /^(b|i|u|s|a|code|pre|blockquote)$/, s.text);
        if (close) assert.equal(stack.pop(), tag, s.text);
        else stack.push(tag);
      }
      assert.equal(stack.length, 0, s.text);
      assert.doesNotMatch(s.text.replace(/<\/?[a-z]+[^>]*>/g, ""), /[<>]|undefined|\[object|NaN/, s.text);
      assert.ok(s.text.length <= 4096);
    }
    for (const row of (s.reply_markup && s.reply_markup.inline_keyboard) || []) {
      assert.ok(row.length > 0);
      for (const b of row) if (b.callback_data) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);
    }
  }
}

const user = (over = {}) => ({ id: "7", first_name: "Ann", preferred_lang: "ru", ...over });
const richDb = (over = {}) => ({
  users: { 7: user() },
  subscriptions: { 7: { uid: "7", chat_id: "7", kind: "TEACHER", target_id: "t1", title: "KARIMOV <A>", notify: true } },
  hemis_users: { 7: { full_name: "Ann <x>", group: "1-5a-26", gpa: 4.5, attendance: { total_hours: 6, excused_hours: 2, unexcused_hours: 4, records_count: 3 }, exams: [{ subject: "Law & <order>", date: "2099-01-10", time: "10:00", room: "B-1" }], contract: { total: 100, paid: 40, debt: 60 }, gpa_list: [{ year: "2025", gpa: 4.5 }] } },
  moodle_users: { 7: { token: "tok", username: "ann", fullname: "Ann <y>", deadlines: [{ id: 1, name: "Essay <1>", time: 4070908800, course: "A&B" }], grades: [{ course: "Law <c>", items: [{ name: "Quiz", score: "9" }] }] } },
  feedbacks: [{ id: "fb_aaaaaaaa1b2c3", ts: "2026-12-01 10:00:00", uid: "7", name: "Ann", username: "@ann", category: "bug", message: "It <breaks>", messages: [] }],
  ...over,
});

test("every menu screen is valid Telegram markup in every language", async () => {
  moodle._setHttp(async () => { throw new Error("moodle down"); });
  const modes = ["home", "pick", "events", "status", "help", "tprompt", "sprompt", "my", "today", "week", "digest", "moodle", "deadlines", "grades", "notify", "hemis", "nb", "gpa", "contract", "exams", "tickets"];
  for (const db of [{ users: { 7: user() } }, richDb()]) {
    for (const lang of ["uz", "ru", "en"]) {
      const w = setup({ db });
      for (const m of modes) await press(`m:${m}:${lang}`, { ...ANN, id: 7 });
      const edits = w.sent.filter((s) => s.method === "editMessageText");
      assert.equal(edits.length, modes.length, `${lang}: ${w.sent.map((s) => s.text).join("|").slice(0, 300)}`);
      assertValid(w);
      await new Promise((r) => setTimeout(r, 0));
    }
    // Rate limits are per user; continue as if a minute had passed.
  }
  moodle._setHttp(null);
});

test("commands, keyboard labels of old versions and free text are told apart", () => {
  assert.deepEqual(parse("/today@uwed_bot"), { cmd: "today", arg: "" });
  assert.deepEqual(parse("/login ann my pass"), { cmd: "login", arg: "ann my pass" });
  assert.deepEqual(parse("!отзыв всё хорошо"), { cmd: "feedback", arg: "всё хорошо" });
  assert.equal(parse("🎓 Moodle & Оценки").cmd, "moodle");
  assert.equal(parse("🔔 Meniꞑ jadvalim").cmd, "my");
  assert.equal(parse("ℹ️ Помощь").cmd, "help");
  assert.equal(parse("🔄 Перезапуск / Статус").cmd, "status");
  assert.equal(parse("Karimov").cmd, null);
  assert.equal(parse("/mymoney").cmd, "mymoney"); // not "/my"
  for (const l of ["uz", "ru", "en"]) {
    for (const row of rooms.replyKeyboard("https://x/", l, 7).keyboard) for (const b of row) if (!b.web_app) assert.ok(parse(b.text).cmd, b.text);
  }
});

test("admin commands need the admin's ID: a matching username is not enough", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  const fake = { id: 71, username: "bxdxbxy", first_name: "x", language_code: "ru" };
  await say("/block 7", fake);
  await say("/broadcast hi", fake);
  await press("adm:blk:7:1", fake);
  assert.equal(w.stored().users[7].blocked, undefined);
  assert.equal(w.sent.filter((s) => s.method === "sendMessage").length, 0);
  await say("/block 7", { id: ADMIN, first_name: "A" });
  assert.equal(w.stored().users[7].blocked, true);
  w.sent.length = 0;
  await say("/today");
  assert.equal(w.sent.length, 0, "blocked users get no answers");
});

test("webhook secret: a wrong or missing token is refused, no secret means no admin rights", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  process.env.TELEGRAM_WEBHOOK_SECRET = "s3cret";
  const adminMsg = { message: { message_id: 1, from: { id: ADMIN }, chat: { id: ADMIN, type: "private" }, text: "/block 7" } };
  try {
    assert.equal((await post(adminMsg)).status, 403);
    assert.equal((await post(adminMsg, { "x-telegram-bot-api-secret-token": "nope" })).status, 403);
    assert.equal(w.sent.length, 0);
  } finally {
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
  }
  process.env.VERCEL = "1";
  try {
    await post(adminMsg, { "x-real-ip": "203.0.113.9" });
    assert.notEqual(w.stored().users[7].blocked, true);
    await post(adminMsg, { "x-real-ip": "149.154.167.220" });
    assert.equal(w.stored().users[7].blocked, true);
  } finally {
    delete process.env.VERCEL;
  }
});

test("/login deletes the message with the password and never stores it", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  moodle._setHttp(async (url, { body }) => {
    const f = new URLSearchParams(body);
    if (url.includes("/login/")) return httpReply(200, f.get("password") === "pa ss" ? { token: "tok9" } : { errorcode: "invalidlogin" });
    return httpReply(200, { core_webservice_get_site_info: { userid: 5, fullname: "Ann B" }, core_enrol_get_users_courses: [{ id: 1, fullname: "Law" }], core_calendar_get_action_events_by_timesort: { events: [{ id: 3, name: "Essay", timestart: 4070908800 }] }, gradereport_user_get_grade_items: {} }[f.get("wsfunction")] || {});
  });
  try {
    await say("/login ann wrong");
    assert.equal(w.sent[0].method, "deleteMessage");
    assert.match(texts(w), /Неверный логин/);
    await say("/login ann pa ss");
    const rec = w.stored().moodle_users[7];
    assert.equal(rec.token, "tok9");
    assert.equal(rec.deadlines[0].time, 4070908800);
    assert.doesNotMatch(JSON.stringify(w.stored()), /pa ss|wrong/);
    await press("m:tgl:grades:ru");
    await say("/logout");
    const left = w.stored().moodle_users[7];
    assert.equal(left.token, undefined);
    assert.equal(left.notify_grades, false, "preferences survive a logout");
  } finally {
    moodle._setHttp(null);
  }
});

test("Moodle being down is not reported as a wrong password", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  moodle._setHttp(async () => { throw new Error("ETIMEDOUT"); });
  await say("/login ann right");
  moodle._setHttp(null);
  assert.match(texts(w), /не отвечает/);
  assert.doesNotMatch(texts(w), /Неверный/);
});

test("ticket dialogue: user -> admin reply -> user reply", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  await say("/feedback Сломалось <script>");
  const no = /#([A-Z0-9]{5})/.exec(texts(w))[1];
  const toAdmin = w.sent.find((s) => String(s.chat_id) === String(ADMIN));
  assert.match(toAdmin.text, /&lt;script&gt;/);
  await say("Починили", { id: ADMIN, first_name: "A" }, { reply_to_message: { from: { is_bot: true }, text: `🎫 #${no} · suggestion` } });
  const toUser = w.sent.filter((s) => String(s.chat_id) === "7").pop();
  assert.match(toUser.text, /Починили/);
  await say("Спасибо", ANN, { reply_to_message: { from: { is_bot: true }, text: `💬 Ответ на ваше обращение #${no}` } });
  const t = w.stored().feedbacks[0];
  assert.deepEqual(t.messages.map((m) => m.from), ["admin", "user"]);
  // Somebody else cannot write into the ticket by quoting its number.
  await say("взлом", { id: 99, first_name: "E", language_code: "ru" }, { reply_to_message: { from: { is_bot: true }, text: `💬 #${no}` } });
  assert.equal(w.stored().feedbacks[0].messages.length, 2);
  await say(`/close ${no}`, { id: ADMIN, first_name: "A" });
  assert.equal(w.stored().feedbacks[0].status, "closed");
  assertValid(w);
});

test("only one's own contact is saved", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  await say("", ANN, { contact: { phone_number: "+111", user_id: 8 } });
  assert.notEqual(w.stored().users[7].phone, "+111");
  await say("", ANN, { contact: { phone_number: "+777", user_id: 7 } });
  assert.equal(w.stored().users[7].phone, "+777");
});

test("search finds rooms (Cyrillic too), teachers and groups; pinning keeps the target", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  await say("а101");
  assert.match(texts(w), /A-101/);
  w.sent.length = 0;
  await say("каримов");
  const buttons = w.sent.find((s) => s.reply_markup).reply_markup.inline_keyboard.flat();
  assert.ok(buttons.some((b) => b.callback_data && b.callback_data.startsWith("p:ru:T:t1:")));
  w.sent.length = 0;
  await say("1-5a");
  const g = w.sent.find((s) => s.reply_markup).reply_markup.inline_keyboard.flat().find((b) => /grp_/.test(b.callback_data || ""));
  assert.ok(g, "group button");
  await press(g.callback_data);
  await press("sub:ru:S:grp_1-5a-26", ANN, { text: "👤 1-5a-26\n…" });
  assert.equal(w.stored().subscriptions[7].target_id, "grp:1-5a-26");
  await say("<img src=x>");
  assertValid(w);
});

test("a room report from the bot is shown with its age", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  await press("cr:ru:A-101:locked");
  assert.equal(w.stored().room_reports["A-101"].status, "locked");
  assert.match(w.sent.find((s) => s.method === "editMessageText").text, /0 мин назад/);
  await press("cr:ru:A-101:__proto__");
  await press("rm:ru:NOPE:1");
  assertValid(w);
});

test("personal data is not shown in groups", async () => {
  const w = setup({ db: richDb() });
  const chat = { id: -100, type: "supergroup" };
  await post({ message: { message_id: 1, from: ANN, chat, text: "/grades" } });
  await post({ message: { message_id: 2, from: ANN, chat, text: "just talking about Moodle" } });
  await press("m:gpa:ru", ANN, { chat });
  assert.doesNotMatch(texts(w), /Quiz|4\.50/);
  assert.equal(w.sent.filter((s) => s.method === "sendMessage").length, 1);
});

test("maintenance mode answers users once and still serves the admin", async () => {
  const w = setup({ db: { users: { 7: user() }, maintenance_mode: true } });
  await say("/start", { ...ANN, id: 555 });
  await say("/start", { ...ANN, id: 555 });
  assert.equal(w.sent.length, 1);
  await say("/tech off", { id: ADMIN, first_name: "A" });
  assert.equal(w.stored().maintenance_mode, false);
});

test("a re-delivered update is processed once", async () => {
  const w = setup({ db: { users: { 7: user() } } });
  const message = { message_id: 1, from: { ...ANN, id: 321 }, chat: { id: 321, type: "private" }, text: "/help" };
  await post({ update_id: 999999, message });
  await post({ update_id: 999999, message });
  assert.equal(w.sent.length, 1);
});

test("/start gives the keyboard's app a signed identity", async () => {
  const w = setup({ db: {} });
  await say("/start", { ...ANN, id: 4242 });
  const url = new URL(w.sent[0].reply_markup.keyboard[0][0].web_app.url);
  assert.deepEqual(verifyLaunchToken(url.searchParams.get("lt")), { id: 4242 });
});

test("the current slot rolls over to the right day", () => {
  const at = (d, t) => rooms.currentSlot("ru", clock(tashkentToMs(d, t)));
  assert.deepEqual([at("2026-12-21", "08:00").day, at("2026-12-21", "08:00").slot, at("2026-12-21", "08:00").live], [1, 1, false]);
  assert.equal(at("2026-12-21", "10:00").live, true);
  assert.deepEqual([at("2026-12-21", "21:00").day, at("2026-12-21", "21:00").today], [2, false]);
  assert.equal(at("2026-12-26", "21:00").day, 1);
  assert.equal(at("2026-12-27", "10:00").day, 1);
});

test("old buttons without a language still work, garbage does not crash", () => {
  assert.deepEqual(rooms.parseState("v:B:3:1:2:0"), { lang: "uz", building: "B", floor: 3, day: 1, slot: 2, offices: false });
  assert.equal(rooms.parseState("v:ru:Z:3:1:2:0"), null);
  assert.equal(rooms.parseState("v:ru:B:3:9:2:0"), null);
});

test("block views fit into one Telegram message with the real campus data", () => {
  const snap = require("../../public/snapshot.json");
  let longest = 0;
  for (const b of ["A", "B", "D"]) {
    for (const f of ["A", 1]) for (let d = 1; d <= 6; d++) for (let s = 1; s <= 8; s++) for (const o of [0, 1]) {
      longest = Math.max(longest, rooms.blockView(snap, rooms.parseState(`v:en:${b}:${f}:${d}:${s}:${o}`)).text.length);
    }
  }
  assert.ok(longest > 1000 && longest <= 4096, String(longest));
});
