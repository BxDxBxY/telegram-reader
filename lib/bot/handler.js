"use strict";
// Routes one Telegram update to a screen. Screens return { text, kb }; this
// file sends them, checks who is asking and records what happened.
const { L10N, tr, langOr, toNewUz, getMaintenanceMessage } = require("./l10n");
const { pt } = require("./personal-i18n");
const { app, fits, packId, unpackId } = require("./ui");
const rooms = require("./rooms");
const me = require("./personal");
const admin = require("./admin");
const { campusEvents } = require("./events");
const { statusView } = require("./status");
const { loadDb } = require("../db");
const { loadSnapshot } = require("../snapshot");
const { getSchedule, scheduleMonday } = require("../schedule");
const { recordTelemetry } = require("../record");
const { searchTeachers, searchStudents } = require("../people");
const { searchAll } = require("../search");
const { publicReports } = require("../crowd");
const { buildScheduleIcs } = require("../ics");
const { replyToTicket, userReply, notifyAdmins } = require("../support");
const tickets = require("../tickets");
const moodle = require("../moodle");
const telegram = require("../telegram");
const { isAdminId } = require("../config");
const { allow } = require("../ratelimit");
const { esc } = require("../html");
const { runInBackground } = require("../background");
const log = require("../log");

const GUEST_WORD = { ru: "Группа", uz: "Guruh", en: "Group" };

// Reply-keyboard labels, including those of keyboards sent by older versions.
const BUTTONS = [
  [/Qayta yuklash|Перезапуск|System Status/i, "status"],
  [/Dedlayn|Дедлайн|Deadlines/i, "deadlines"],
  [/Moodle/i, "moodle"],
  [/HEMIS/i, "hemis"],
  [/^\S*\s*(Baholar|Оценки)/i, "grades"],
  [/^\S*\s*(Экзамены|Imtihonlar)/i, "exams"],
  [/^\S*\s*(Пропуски|Davomat)/i, "nb"],
  [/^\S*\s*(Контракт|Kontrakt)/i, "contract"],
  [/Bugungi darslar|Пары сегодня/i, "today"],
  [/Eslatmalar|Напоминания/i, "notify"],
  [/Meni(ng|ꞑ) jadvalim|Моё расписание|My Schedule/i, "my"],
  [/Bõş xonalarni|Найти пустую|Find Free/i, "rooms"],
  [/Tadbirlar|Мероприятия|Campus Events/i, "events"],
  [/Taklif va Fikr|Оставить отзыв|Send Feedback/i, "feedback"],
  [/^\S*\s*(Yordam|Помощь|Help)$/i, "help"],
];

const ALIASES = {
  now: "rooms", mysched: "my", exam: "exams", attendance: "nb", restart: "status", fix: "status", repair: "status",
  settings: "notify", ticket: "tickets", search: "find",
};

/** "/cmd@bot args" or a keyboard label -> { cmd, arg } */
function parse(text) {
  const m = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text);
  if (m) {
    const cmd = m[1].toLowerCase();
    return { cmd: ALIASES[cmd] || cmd, arg: (m[2] || "").trim() };
  }
  const fb = /^!(?:fikr|отзыв|feedback)\s*([\s\S]*)$/i.exec(text);
  if (fb) return { cmd: "feedback", arg: fb[1].trim() };
  if (text.length <= 60) for (const [re, cmd] of BUTTONS) if (re.test(text)) return { cmd, arg: "" };
  return { cmd: null, arg: text };
}

function langFor(db, from) {
  const u = db.users[String(from.id)];
  if (u && L10N[u.preferred_lang]) return u.preferred_lang;
  const lc = String(from.language_code || "ru").slice(0, 2);
  return L10N[lc] ? lc : "ru";
}

/** Everything a screen may need for one update. */
async function context(from, chat, base, trusted) {
  const [db, snap] = await Promise.all([loadDb(), loadSnapshot()]);
  const uid = String(from.id);
  return { db, snap, from, uid, chatId: chat.id, isPrivate: !chat.type || chat.type === "private", lang: langFor(db, from), base, isAdmin: trusted && isAdminId(uid) };
}

const send = (ctx, view) => telegram.sendMessage(ctx.chatId, view.text, view.kb ? { reply_markup: view.kb } : {});
const track = (ctx, action, detail = "", extra = {}) => recordTelemetry({ user: ctx.from, action, detail, source: "bot", ...extra });

/** Statistics must not delay the answer: write them after responding if we can. */
const note = async (ctx, action, detail = "", extra = {}) => {
  const run = () => track(ctx, action, detail, extra);
  if (!runInBackground("bot_note", run)) await run();
};

// ---------- screens shared by commands and buttons ----------

const appButton = (ctx, lang, tab) => [{ text: tr(lang).openApp, web_app: { url: app(ctx.base, lang, tab) } }];
const homeButton = (lang) => [{ text: tr(lang).backHomeBtn, callback_data: `m:home:${lang}` }];

async function freshDb(ctx) {
  ctx.db = await loadDb(true);
  return ctx.db;
}

const PERSONAL = {
  today: async (c, l) => me.today(await freshDb(c), c.uid, l, c.base),
  week: async (c, l) => me.week(await freshDb(c), c.uid, l, c.base),
  digest: async (c, l) => me.digest(await freshDb(c), c.uid, l, c.base, c.snap),
  moodle: async (c, l) => me.moodleHome(await freshDb(c), c.uid, l, c.base),
  deadlines: async (c, l) => me.deadlines(await freshDb(c), c.uid, l, c.base),
  grades: async (c, l) => me.grades(await freshDb(c), c.uid, l, c.base),
  notify: async (c, l) => me.settings(await freshDb(c), c.uid, l),
  hemis: async (c, l) => me.hemis(await freshDb(c), c.uid, l, c.base, "hemis"),
  nb: async (c, l) => me.hemis(await freshDb(c), c.uid, l, c.base, "nb"),
  gpa: async (c, l) => me.hemis(await freshDb(c), c.uid, l, c.base, "gpa"),
  contract: async (c, l) => me.hemis(await freshDb(c), c.uid, l, c.base, "contract"),
  exams: async (c, l) => me.exams(await freshDb(c), c.uid, l, c.base, c.snap),
  tickets: async (c, l) => me.myTickets(await freshDb(c), c.uid, l),
  my: async (c, l) => {
    const sub = (await freshDb(c)).subscriptions[c.uid];
    if (!sub || !sub.target_id) return me.today(c.db, c.uid, l, c.base);
    return me.person(c.snap, { code: sub.kind === "TEACHER" ? "T" : "S", id: String(sub.target_id), day: rooms.currentSlot(l).day, lang: l, base: c.base, name: sub.title });
  },
};
PERSONAL.mrefresh = PERSONAL.moodle; // button of older messages

const PUBLIC = {
  home: async (c, l) => rooms.homeHub(c.snap, l, c.base),
  pick: async (c, l) => rooms.blockPicker(c.snap, l, c.base),
  events: async (c, l) => campusEvents(c.db, l, c.base),
  help: async (c, l) => ({ text: tr(l).helpText, kb: rooms.homeHub(c.snap, l, c.base).kb }),
  status: async (c, l) => statusView(c.snap, l, c.base),
  tprompt: async (c, l) => ({ text: tr(l).teacherPrompt, kb: { inline_keyboard: [appButton(c, l), homeButton(l)] } }),
  sprompt: async (c, l) => ({ text: tr(l).studentPrompt, kb: { inline_keyboard: [appButton(c, l), homeButton(l)] } }),
};
PUBLIC.rooms = PUBLIC.pick;
PUBLIC.fix = PUBLIC.restart = PUBLIC.status;

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

async function roomScreen(ctx, room, day, lang) {
  const live = await getSchedule({ type: "ROOM", id: room.id, week: scheduleMonday(), lang });
  const events = live.data.map((e) => ({ d: e.week_day, s: e.slot_id, t: e.title, i: e.instructor, st: e.study_type, ln: e.lesson_name, lf: e.lesson_format }));
  const report = publicReports(ctx.db.room_reports)[String(room.name).toUpperCase()];
  return rooms.roomView(room, day, events, report, lang);
}

// ---------- commands ----------

async function start(ctx, arg) {
  const hub = rooms.homeHub(ctx.snap, ctx.lang, ctx.base);
  await telegram.sendMessage(ctx.chatId, hub.text, ctx.isPrivate ? { reply_markup: rooms.replyKeyboard(ctx.base, ctx.lang, ctx.uid) } : {});
  await telegram.sendMessage(ctx.chatId, "👇", { reply_markup: hub.kb });
  await note(ctx, "bot_start", arg);
}

async function login(ctx, arg, message) {
  const t = pt(ctx.lang);
  const m = /^(\S+)\s+([\s\S]+)$/.exec(arg);
  if (!m) return send(ctx, me.moodleLoginView(ctx.lang, ctx.base));
  // The password must not stay in the chat history, whatever happens next.
  const gone = await telegram.call("deleteMessage", { chat_id: ctx.chatId, message_id: message.message_id });
  const warn = gone.ok ? "" : `\n\n${t.loginKeep}`;
  if (!ctx.isPrivate) return send(ctx, { text: t.privateOnly + warn });
  if (!allow(`login:${ctx.uid}`, 5, 10 * 60000)) return send(ctx, { text: t.slow + warn });
  const r = await moodle.login(m[1], m[2].trim());
  if (!r.ok) return send(ctx, { text: (r.error === "bad_login" ? t.loginBad : t.loginDown) + warn });
  const acc = await moodle.fetchAccount(r.token);
  const db = await track(ctx, "moodle_login", (acc.info && acc.info.fullname) || "", {
    moodle: {
      token: r.token, username: m[1],
      ...(acc.ok ? { fullname: acc.info.fullname, userid: acc.info.userid, courses: acc.courses, deadlines: acc.deadlines, grades: acc.grades } : {}),
    },
  });
  if (!db) return send(ctx, { text: t.notSaved + warn });
  const view = await me.moodleHome(db, ctx.uid, ctx.lang, ctx.base);
  return send(ctx, { ...view, text: `${t.loginOk}\n\n${view.text}${warn}` });
}

async function logout(ctx) {
  await track(ctx, "moodle_logout", "", { moodle: { disconnect: true } });
  return send(ctx, { text: pt(ctx.lang).logoutOk });
}

async function feedback(ctx, arg) {
  const t = pt(ctx.lang);
  if (!arg) return send(ctx, { text: tr(ctx.lang).feedbackPrompt, kb: { inline_keyboard: [appButton(ctx, ctx.lang, "feedback")] } });
  if (!allow(`feedback:${ctx.uid}`, 5, 10 * 60000)) return send(ctx, { text: t.slow });
  const db = await track(ctx, "submit_feedback", arg, { feedback: { message: arg } });
  const ticket = db && db.feedbacks.find((f) => String(f.uid) === ctx.uid);
  if (!ticket) return send(ctx, { text: t.notSaved });
  await send(ctx, { text: t.ticketSaved(tickets.shortId(ticket)) });
  return notifyAdmins(ticket, ticket.message);
}

const COMMANDS = { start, login, logout, feedback, find: (ctx, arg) => (arg ? search(ctx, arg) : send(ctx, { text: tr(ctx.lang).teacherPrompt })) };

/** Free text: a room, teacher, group, student or event. */
async function search(ctx, text) {
  const { lang, snap } = ctx;
  const t = tr(lang);
  const day = rooms.currentSlot(lang).day;
  const room = rooms.findRoom(snap, text);
  if (room) {
    await send(ctx, await roomScreen(ctx, room, day, lang));
    return note(ctx, "bot_room", room.name);
  }
  const q = text.slice(0, 80);
  const [teachersRes, studentsRes] = await Promise.all([searchTeachers(q, lang), searchStudents(q, lang)]);
  const found = searchAll(q, { snap: { ...snap, teachers: [...(teachersRes.data || []), ...(snap.teachers || [])] }, students: studentsRes.data || [], events: ctx.db.campus_events, lang }, 5);
  const rows = [];
  const add = (label, data) => { if (fits(data)) rows.push([{ text: label.slice(0, 60), callback_data: data }]); };
  for (const r of found.rooms) add(`🚪 ${r.name}`, `rm:${lang}:${r.name}:${day}`);
  const seen = new Set();
  for (const x of found.teachers) if (!seen.has(x.id) && seen.add(x.id)) add(`👨‍🏫 ${toNewUz(x.name, lang)}`, `p:${lang}:T:${packId(x.id)}:${day}`);
  for (const g of found.groups) add(`👥 ${GUEST_WORD[langOr(lang)]}: ${g.name}`, `p:${lang}:S:${packId(g.id)}:${day}`);
  for (const s of found.students) add(`🎓 ${toNewUz(s.name, lang)}`, `p:${lang}:S:${packId(s.id)}:${day}`);
  const events = found.events.slice(0, 3).map((e) => `🗓 <b>${esc(toNewUz(e.name, lang))}</b> — <code>${esc(e.date || "")} ${esc(e.time || "")}</code>`);
  const hit = rows.length || events.length;
  await send(ctx, {
    text: [hit ? t.searchResults(esc(q)) : t.notFound(esc(q)), ...(events.length ? ["", ...events] : [])].join("\n"),
    kb: { inline_keyboard: [...rows.slice(0, 14), appButton(ctx, lang)] },
  });
  return note(ctx, "bot_search", q);
}

/** A reply to one of our "#A7K2Q" messages continues that ticket. */
async function ticketReply(ctx, message) {
  const quoted = message.reply_to_message;
  const no = quoted && quoted.from && quoted.from.is_bot && (/(?:🎫|💬)[^\n]*#([A-Z0-9]{5})\b/.exec(quoted.text || "") || [])[1];
  if (!no || !message.text || message.text.startsWith("/")) return false;
  if (ctx.isAdmin && /^🎫/.test(quoted.text)) {
    await send(ctx, admin.replied(await replyToTicket(no, message.text)));
    return true;
  }
  const r = await userReply(ctx.uid, no, message.text);
  if (!r) return false;
  await send(ctx, { text: r.ok ? pt(ctx.lang).ticketAdded(no) : pt(ctx.lang).notSaved });
  return true;
}

async function shareContact(ctx, contact) {
  // Forwarding someone else's contact must not attach their number to this account.
  if (String(contact.user_id || "") !== ctx.uid) return send(ctx, { text: pt(ctx.lang).contactOther });
  await recordTelemetry({ user: { ...ctx.from, phone_number: contact.phone_number }, action: "bot_share_contact", source: "bot" });
  return send(ctx, { text: tr(ctx.lang).contactSaved });
}

async function onMessage(message, base, trusted) {
  const from = message.from;
  if (!from || from.is_bot || !message.chat) return;
  const ctx = await context(from, message.chat, base, trusted);
  const text = String(message.text || "").trim();
  // In groups react to commands only.
  if (!ctx.isPrivate && !text.startsWith("/")) return;
  const user = ctx.db.users[ctx.uid];
  if (!ctx.isAdmin) {
    if (user && user.blocked) return;
    if (ctx.db.maintenance_mode === true) {
      if (/^\/login\s+\S+\s+\S/i.test(text)) await telegram.call("deleteMessage", { chat_id: ctx.chatId, message_id: message.message_id });
      if (allow(`maint:${ctx.uid}`, 1, 60000)) await send(ctx, { text: getMaintenanceMessage(ctx.lang) });
      return;
    }
    if (!allow(`bot:${ctx.uid}`, 40, 60000)) {
      if (allow(`slow:${ctx.uid}`, 1, 60000)) await send(ctx, { text: pt(ctx.lang).slow });
      return;
    }
  }
  if (message.contact) return shareContact(ctx, message.contact);
  if (!text) return;
  if (await ticketReply(ctx, message)) return;

  const { cmd, arg } = parse(text);
  if (cmd && ctx.isAdmin) {
    if (has(admin.COMMANDS, cmd)) {
      const view = await admin.COMMANDS[cmd](arg, { chatId: ctx.chatId, base });
      if (view) await send(ctx, view);
      return;
    }
    if (cmd === "tickets") return send(ctx, await admin.ticketList());
  } else if (cmd && has(admin.COMMANDS, cmd)) return; // do not reveal admin commands

  if (cmd && has(COMMANDS, cmd)) return COMMANDS[cmd](ctx, arg, message);
  if (cmd && has(PERSONAL, cmd)) {
    await send(ctx, ctx.isPrivate ? await PERSONAL[cmd](ctx, ctx.lang) : { text: pt(ctx.lang).privateOnly });
    return note(ctx, `bot_${cmd}`);
  }
  if (cmd && has(PUBLIC, cmd)) {
    await send(ctx, await PUBLIC[cmd](ctx, ctx.lang));
    return note(ctx, `bot_${cmd === "rooms" ? "find_rooms" : cmd}`);
  }
  if (cmd) return send(ctx, { text: tr(ctx.lang).helpText });
  return search(ctx, text);
}

// ---------- inline buttons ----------

async function setPreference(ctx, field, lang) {
  const patch = me.toggled(await freshDb(ctx), ctx.uid, field);
  if (!patch) return {};
  const db = await track(ctx, "save_settings", field, { moodle: patch });
  return { view: me.settings(db || ctx.db, ctx.uid, lang), toast: db ? pt(lang).saved : pt(lang).notSaved };
}

async function menuButton(ctx, data) {
  const [, mode, a, b] = data.split(":");
  if (mode === "tgl") return setPreference(ctx, a, langOr(b || ctx.lang));
  const lang = langOr(a);
  if (mode === "mlogout") {
    const db = await track(ctx, "moodle_logout", "", { moodle: { disconnect: true } });
    return { view: await me.moodleHome(db || ctx.db, ctx.uid, lang, ctx.base), toast: db ? "🚪" : pt(lang).notSaved };
  }
  if (has(PERSONAL, mode)) return { view: await PERSONAL[mode](ctx, lang) };
  if (!has(PUBLIC, mode)) return { toast: pt(lang).expired };
  const view = await PUBLIC[mode](ctx, lang);
  if (mode !== "home") return { view };
  ctx.after = () => recordTelemetry({ user: { ...ctx.from, preferred_lang: lang }, action: "bot_lang", detail: lang, source: "bot" });
  return { view, toast: { ru: "🇷🇺 Русский", en: "🇬🇧 English", uz: "🇺🇿 Õzbekça" }[lang] };
}

async function personButton(ctx, data) {
  const m = /^(p|sub|ics):(?:(uz|ru|en):)?([TS]):(.+?)(?::([1-6]))?$/.exec(data);
  if (!m) return {};
  const lang = m[2] || "uz";
  const code = m[3];
  const id = unpackId(m[4]);
  const type = code === "T" ? "TEACHER" : "STUDENT";
  const known = [...(ctx.snap.teachers || []), ...(ctx.snap.students || [])].find((x) => x.id === id);
  // The button's own message starts with "👤 <name>": the only place a student's name is known.
  const shown = (/^👤 (.+)$/m.exec((ctx.message && ctx.message.text) || "") || [])[1];
  const title = (known && (known.group || known.full_name)) || shown || `${type} ${id.slice(0, 8)}`;

  if (m[1] === "p") {
    const view = await me.person(ctx.snap, { code, id, day: Number(m[5]) || rooms.currentSlot(lang).day, lang, base: ctx.base, name: shown });
    ctx.after = () => note(ctx, code === "T" ? "bot_teacher" : "bot_student", view.label);
    return { view };
  }
  if (m[1] === "sub") {
    const db = await track(ctx, "bot_subscribe", `${type}:${title}`, { subscription: { kind: type, target_id: id, title, lang, notify: true } });
    return { toast: db ? tr(lang).subSaved : pt(lang).notSaved, alert: true };
  }
  const week = scheduleMonday();
  const res = await getSchedule({ type, id, week, lang });
  const { ics, count } = buildScheduleIcs({ title, period: "weekly", baseDateStr: week, events: res.data });
  if (!count) return { toast: pt(lang).icsNone, alert: true };
  const sent = await telegram.sendDocument(ctx.chatId, "uwed_schedule.ics", ics, { caption: `📅 ${title} · ${week}`, mime: "text/calendar; charset=utf-8" });
  return { toast: sent.ok ? pt(lang).icsSent : pt(lang).failed };
}

async function roomButton(ctx, data) {
  const m = /^(rm|cr):(?:(uz|ru|en):)?([^:]+):([a-z_]+|[1-6])$/.exec(data);
  const room = m && ctx.snap.rooms.find((r) => r.name === m[3]);
  if (!room) return {};
  const lang = m[2] || "uz";
  if (m[1] === "rm") {
    ctx.after = () => note(ctx, "bot_room", room.name);
    return { view: await roomScreen(ctx, room, Number(m[4]) || rooms.currentSlot(lang).day, lang) };
  }
  if (!["open", "busy_students", "locked"].includes(m[4])) return {};
  const db = await track(ctx, "bot_crowd_room", `${room.name}:${m[4]}`, { room_report: { room: room.name, status: m[4] } });
  if (db) ctx.db = db;
  return { view: await roomScreen(ctx, room, rooms.currentSlot(lang).day, lang), toast: db ? pt(lang).crowdSaved : pt(lang).notSaved };
}

async function route(ctx, data) {
  if (data.startsWith("m:")) return menuButton(ctx, data);
  if (data.startsWith("v:")) {
    const st = rooms.parseState(data);
    if (!st) return {};
    ctx.after = () => note(ctx, "bot_block", `${st.building}:${st.floor || "A"}`);
    return { view: rooms.blockView(ctx.snap, st) };
  }
  if (/^(rm|cr):/.test(data)) return roomButton(ctx, data);
  if (/^(p|sub|ics):/.test(data)) return personButton(ctx, data);
  return {};
}

async function onCallback(cb, base, trusted) {
  const answer = (toast, alert) => telegram.call("answerCallbackQuery", { callback_query_id: cb.id, ...(toast ? { text: String(toast).slice(0, 190), show_alert: Boolean(alert) } : {}) });
  if (!cb.from || !cb.message || !cb.message.chat) return answer();
  const ctx = await context(cb.from, cb.message.chat, base, trusted);
  ctx.message = cb.message;
  const data = String(cb.data || "");
  const t = pt(ctx.lang);
  const user = ctx.db.users[ctx.uid];
  if (!ctx.isAdmin) {
    if (user && user.blocked) return answer(t.blocked, true);
    if (ctx.db.maintenance_mode === true) return answer(t.maintenance, true);
    if (!allow(`bot:${ctx.uid}`, 40, 60000)) return answer(t.slow, true);
    if (data.startsWith("adm:")) return answer();
  }
  const mode = data.startsWith("m:") ? data.split(":")[1] : "";
  if (!ctx.isPrivate && (has(PERSONAL, mode) || ["tgl", "mlogout"].includes(mode) || data.startsWith("sub:"))) return answer(t.privateOnly, true);

  let out;
  try {
    out = data.startsWith("adm:") ? await admin.onButton(data, { base }) : await route(ctx, data);
  } catch (e) {
    log.error("bot.button_failed", { data, error: e });
    return answer(t.failed, true); // never leave the button spinning
  }
  const { view, toast, alert } = out;
  await Promise.all([
    answer(toast || (view ? "" : t.expired), alert),
    view && telegram.call("editMessageText", {
      chat_id: ctx.chatId, message_id: cb.message.message_id, text: view.text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: view.kb,
    }),
  ]);
  if (ctx.after) await ctx.after();
}

const seen = new Set(); // Telegram re-delivers an update if our answer was slow

async function handleUpdate(update, { base, trusted }) {
  if (update.update_id !== undefined) {
    if (seen.has(update.update_id)) return;
    seen.add(update.update_id);
    if (seen.size > 500) seen.delete(seen.values().next().value);
  }
  if (update.message) return onMessage(update.message, base, trusted);
  if (update.callback_query) return onCallback(update.callback_query, base, trusted);
}

const knows = (cmd) => has(COMMANDS, cmd) || has(PERSONAL, cmd) || has(PUBLIC, cmd);

module.exports = { handleUpdate, parse, knows };
