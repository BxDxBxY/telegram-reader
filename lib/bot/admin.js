"use strict";
// Admin screens and commands. The caller has already checked the sender's ID.
const { loadDb } = require("../db");
const { loadSnapshot, countEvents } = require("../snapshot");
const { adminControlUser, adminManageChannels, adminSetMaintenance } = require("../record");
const { messageUser, messageEveryone } = require("../outreach");
const { replyToTicket, setTicketStatus } = require("../support");
const { sendDocument } = require("../telegram");
const { tick } = require("../jobs");
const { adminKey } = require("../auth");
const tickets = require("../tickets");
const { tashkentStamp } = require("../time");
const { clip } = require("./ui");
const { esc } = require("../html");

const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ");
const topOf = (map) => Object.entries(map || {}).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `<code>${esc(k)}</code> (${v})`).join(", ") || "—";
const stamp = (ms) => (ms ? tashkentStamp(ms).slice(0, 16) : "—");
const STATUS = { new: "🆕", in_progress: "🛠", answered: "💬", closed: "✅" };

const HELP = [
  "🛠 <b>Команды</b>",
  "• <code>/tickets</code> — обращения · <code>/reply НОМЕР текст</code> · <code>/close НОМЕР</code>",
  "• <code>/msg ID текст</code> · <code>/broadcast текст</code>",
  "• <code>/block ID</code> · <code>/allow ID</code>",
  "• <code>/tech on|off</code> — режим тех. работ",
  "• <code>/sync</code> — обновить расписание · <code>/snapshot</code> — скачать его",
  "• <code>/addchannel @name</code> · <code>/delchannel @name</code> · <code>/channels</code>",
].join("\n");

async function overview(base) {
  const db = await loadDb(true);
  const users = Object.values(db.users).filter((u) => u && String(u.id) !== "12345").sort((a, b) => String(b.last_seen || "").localeCompare(String(a.last_seen || "")));
  const stats = tickets.analytics(db);
  const maint = db.maintenance_mode === true;
  const job = (name, label) => {
    const j = (db.jobs || {})[name];
    return `${label}: ${stamp(j && j.last_success)}${j && j.last_result && j.last_result.error ? " ⚠️" : ""}`;
  };
  const meta = db.campus_snapshot_meta || {};
  const recent = users.slice(0, 10).map((u) => `${u.blocked ? "🚫" : u.bot_blocked ? "🔕" : "✅"} <b>${esc(fullName(u) || "User")}</b> ${u.username ? `@${esc(u.username)}` : ""} [<code>${esc(u.id)}</code>] — ${u.actions_count || 1}`);
  const text = clip([
    "🔒 <b>UWED Helpdesk • Admin</b>",
    ...(db._loaded === false ? ["⚠️ <b>База данных недоступна: показаны неполные данные, изменения не сохранятся.</b>"] : []),
    maint ? "🔴 <b>Тех. работы: бот отвечает только администратору</b>" : "🟢 <b>Открыт для всех</b>",
    `👥 Пользователей: <b>${users.length}</b> (🚫 ${users.filter((u) => u.blocked).length}) · 🔔 подписок: <b>${Object.keys(db.subscriptions).length}</b>`,
    `🎫 Обращения: открыто <b>${stats.open}</b>${stats.overdue ? ` (⚠️ дольше 2 дней: ${stats.overdue})` : ""} · всего ${stats.total}${stats.avg_rating ? ` · ⭐ ${stats.avg_rating}` : ""}`,
    `🗂 Расписание: <code>${stamp(meta.updated_at)}</code> (${esc(meta.source || "—")})`,
    `⏱ ${job("alerts", "уведомления")} · ${job("snapshot", "снимок")} · ${job("channels", "каналы")}`,
    "",
    `🔥 <b>Аудитории:</b> ${topOf(db.counters.rooms)}`,
    `🔎 <b>Поиск:</b> ${topOf(db.counters.searches)}`,
    "", HELP, "",
    "👤 <b>Последние пользователи:</b>",
    ...(recent.length ? recent : ["—"]),
  ]);
  const buttons = users.slice(0, 10).map((u) => ({ text: `${u.blocked ? "🚫" : "✅"} ${(fullName(u) || u.username || String(u.id)).slice(0, 18)}`, callback_data: `adm:u:${u.id}` })).filter((b) => Buffer.byteLength(b.callback_data) <= 64);
  const rows = [
    [maint ? { text: "🟢 Открыть бота для всех", callback_data: "adm:maint:0" } : { text: "🛠 Включить тех. работы", callback_data: "adm:maint:1" }],
    [{ text: `🎫 Обращения (${stats.open})`, callback_data: "adm:tk" }, { text: "🔄 Обновить", callback_data: "adm:list" }],
  ];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  const key = adminKey();
  if (key) rows.push([{ text: "🔒 Панель управления (WebApp)", web_app: { url: `${base}admin.html?v=r7&key=${key}` } }]);
  return { text, kb: { inline_keyboard: rows } };
}

async function userCard(uid) {
  const db = await loadDb(true);
  const u = db.users[String(uid)] || { id: uid };
  const actions = (u.last_actions || []).slice(0, 15).map((a) => `• <code>${esc(String(a.ts || "").slice(5, 16))}</code> — <b>${esc(a.action)}</b>${a.detail ? `: <code>${esc(a.detail)}</code>` : ""}`);
  const mine = tickets.ticketsOf(db, uid);
  return {
    text: [
      "👤 <b>Карточка пользователя</b>",
      `<b>${esc(fullName(u) || "Guest")}</b> ${u.username ? `(@${esc(u.username)})` : ""}`,
      `ID: <code>${esc(u.id)}</code> · 📞 <code>${esc(u.phone || "—")}</code> · ${esc(u.preferred_lang || u.language_code || "uz")}`,
      u.blocked ? "🚫 <b>Доступ закрыт</b>" : u.bot_blocked ? "🔕 <b>Заблокировал бота</b>" : "✅ <b>Доступ разрешён</b>",
      `Действий: <b>${u.actions_count || 0}</b> · был(а): <code>${esc(u.last_seen || "—")}</code>${mine.length ? ` · обращений: <b>${mine.length}</b>` : ""}`,
      "", `✉️ <code>/msg ${esc(u.id)} Здравствуйте!</code>`,
      "", "📜 <b>Последние действия:</b>", ...(actions.length ? actions : ["<i>нет</i>"]),
    ].join("\n"),
    kb: {
      inline_keyboard: [
        [u.blocked ? { text: "✅ Разрешить доступ", callback_data: `adm:blk:${u.id}:0` } : { text: "🚫 Заблокировать", callback_data: `adm:blk:${u.id}:1` }],
        [{ text: "🔄 Обновить", callback_data: `adm:u:${u.id}` }, { text: "← Назад", callback_data: "adm:list" }],
      ],
    },
  };
}

async function ticketList() {
  const db = await loadDb(true);
  const open = db.feedbacks.filter((t) => ["new", "in_progress"].includes(tickets.statusOf(t)));
  const list = (open.length ? open : db.feedbacks).slice(0, 8);
  const s = tickets.analytics(db);
  const lines = [
    `🎫 <b>Обращения</b>: открыто ${s.open}, всего ${s.total}, за 7 дней ${s.last_7_days}`,
    `⭐ ${s.avg_rating ?? "—"} · медиана ответа: ${s.median_reply_mins == null ? "—" : `${s.median_reply_mins} мин`}`, "",
  ];
  for (const t of list) {
    const msg = (t.messages || []).filter((m) => m.from === "user").pop();
    lines.push(`${STATUS[tickets.statusOf(t)]} <b>#${tickets.shortId(t)}</b> · ${esc(t.name)} ${esc(t.username)} · <code>${esc(String(t.ts || "").slice(5, 16))}</code>`, `   ${esc(String((msg && msg.text) || t.message).slice(0, 180))}`);
  }
  if (!list.length) lines.push("Обращений нет.");
  lines.push("", "<code>/reply НОМЕР текст</code> · <code>/close НОМЕР</code>");
  return { text: clip(lines), kb: { inline_keyboard: [[{ text: "🔄 Обновить", callback_data: "adm:tk" }, { text: "← Назад", callback_data: "adm:list" }]] } };
}

const usage = (s) => ({ text: `Использование: <code>${s}</code>` });
const replied = (r) => ({
  text: r.error ? "⚠️ Обращение не найдено." : `${r.ok ? "✅ Ответ сохранён" : "⚠️ Ответ не удалось сохранить"} (#${tickets.shortId(r.ticket)}). ${r.delivered ? "Автор получил сообщение." : "Доставить в Telegram не удалось — автор увидит ответ в Mini App."}`,
});

async function tech(arg) {
  const want = { on: true, 1: true, start: true, off: false, 0: false, stop: false }[String(arg || "").toLowerCase()];
  const db = want === undefined ? await loadDb(true) : await adminSetMaintenance({ enabled: want });
  return { text: `${db.maintenance_mode === true ? "🔴 <b>Тех. работы включены</b>: бот отвечает только вам." : "🟢 <b>Бот открыт для всех.</b>"}\n\n<code>/tech on</code> · <code>/tech off</code>` };
}

async function sync() {
  const out = (await tick({ only: "snapshot", force: true, budgetMs: 40000 })).snapshot || {};
  const snap = await loadSnapshot(true);
  const done = !out.error && !out.skipped;
  return {
    text: [
      done ? "✅ <b>Расписание обновлено из облака</b>" : `⚠️ <b>Обновить не удалось</b>: <code>${esc(out.error || (out.skipped ? "обновление уже выполняется" : "нет ответа"))}</code>\nПрежние данные сохранены.`,
      `🕒 <code>${stamp(snap.updated_at)}</code> · неделя <code>${esc(snap.week_monday || "—")}</code>`,
      `📊 Аудиторий: <b>${(snap.rooms || []).length}</b> · преподавателей: <b>${(snap.teachers || []).length}</b> · занятий: <b>${countEvents(snap.events)}</b>`,
    ].join("\n"),
  };
}

async function sendSnapshot(_arg, { chatId }) {
  const snap = await loadSnapshot(true);
  const r = await sendDocument(chatId, `uwed_snapshot_${stamp(snap.updated_at || Date.now()).replace(/[ :]/g, "-")}.json`, JSON.stringify(snap), {
    caption: `📦 ${snap.week_monday || "?"}: ${(snap.rooms || []).length} аудиторий, ${countEvents(snap.events)} занятий`, mime: "application/json",
  });
  return r.ok ? null : { text: `⚠️ Не удалось отправить: ${esc(r.description || "")}` };
}

async function channels(action, name) {
  if (action !== "sync" && !name) return usage(`/${action === "add" ? "add" : "del"}channel @name`);
  const db = await adminManageChannels({ action, channel: name });
  return { text: `📡 <b>Каналы:</b> ${db.tracked_channels.map((c) => `<code>@${esc(String(c).replace(/^@/, ""))}</code>`).join(", ") || "—"}\n📰 Постов: <b>${db.channel_posts.length}</b>` };
}

async function block(arg, blocked) {
  const uid = arg.split(/\s+/)[0];
  if (!/^[\w-]+$/.test(uid)) return usage(`/${blocked ? "block" : "allow"} ID`);
  await adminControlUser({ target_uid: uid, set_blocked: blocked });
  return userCard(uid);
}

async function broadcastCmd(text) {
  if (!text) return usage("/broadcast текст");
  const r = await messageEveryone(text, { budgetMs: 45000 });
  return { text: `📢 Доставлено <b>${r.delivered}</b> из ${r.total}.${r.gone.length ? ` Заблокировали бота: ${r.gone.length}.` : ""}${r.not_attempted.length ? `\n⚠️ Не хватило времени на ${r.not_attempted.length} получателей.` : ""}` };
}

async function msgCmd(arg) {
  const m = /^(\d+)\s+([\s\S]+)$/.exec(arg);
  if (!m) return usage("/msg ID текст");
  const r = await messageUser(m[1], m[2].trim());
  return { text: r.ok ? `✅ Доставлено: <code>${m[1]}</code>` : `⚠️ Не доставлено <code>${m[1]}</code>: ${esc(r.description || "ошибка")}` };
}

async function replyCmd(arg) {
  const m = /^#?(\w+)\s+([\s\S]+)$/.exec(arg);
  return m ? replied(await replyToTicket(m[1], m[2].trim())) : usage("/reply НОМЕР текст");
}

async function closeCmd(arg) {
  const no = arg.split(/\s+/)[0];
  if (!no) return usage("/close НОМЕР");
  const r = await setTicketStatus(no, "closed");
  return { text: r.ticket ? `✅ #${tickets.shortId(r.ticket)} закрыто` : "⚠️ Обращение не найдено." };
}

/** command -> async (argument string, { chatId, base }) => view | null */
const COMMANDS = {
  admin: (_a, { base }) => overview(base),
  msg: msgCmd, broadcast: broadcastCmd,
  block: (a) => block(a, true), allow: (a) => block(a, false), unblock: (a) => block(a, false),
  tech, maint: tech, maintenance: tech,
  sync, update: sync, refresh: sync, snapshot: sendSnapshot,
  addchannel: (a) => channels("add", a), delchannel: (a) => channels("remove", a), channels: () => channels("sync"),
  reply: replyCmd, close: closeCmd,
};
COMMANDS.stats = COMMANDS.users = COMMANDS.admin;

/** Buttons "adm:…". Returns { view?, toast?, alert? }. */
async function onButton(data, { base }) {
  const [, cmd, a, b] = data.split(":");
  if (cmd === "list") return { view: await overview(base) };
  if (cmd === "tk") return { view: await ticketList() };
  if (cmd === "u") return { view: await userCard(a) };
  if (cmd === "blk") {
    await adminControlUser({ target_uid: a, set_blocked: b === "1" });
    return { view: await userCard(a), toast: b === "1" ? "🚫 Заблокирован" : "✅ Доступ разрешён" };
  }
  if (cmd === "maint") {
    await adminSetMaintenance({ enabled: a === "1" });
    return { view: await overview(base), toast: a === "1" ? "🛠 Тех. работы включены" : "✅ Бот открыт для всех", alert: true };
  }
  if (cmd === "ts") {
    const r = await setTicketStatus(a, b);
    return { toast: r.ok ? `#${a}: ${STATUS[b] || ""}` : "⚠️ Не найдено" };
  }
  return {};
}

module.exports = { COMMANDS, onButton, ticketList, replied };
