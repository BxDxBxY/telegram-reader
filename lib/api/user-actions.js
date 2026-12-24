"use strict";
// Mini App actions performed by ordinary users. `ctx` = { req, res, body, verified, user, uid }.
const { loadDb } = require("../db");
const { recordTelemetry } = require("../record");
const { sendMessage, sendDocument } = require("../telegram");
const { buildScheduleIcs } = require("../ics");
const { buildDigest, langOf } = require("../alerts");
const { getSpecials, scheduleMonday } = require("../schedule");
const { loadSnapshot } = require("../snapshot");
const { publicReports } = require("../crowd");
const { visibleEvents } = require("./public-state");
const tickets = require("../tickets");
const { notifyAdmins, userReply } = require("../support");
const { esc, safeUrl } = require("../html");
const { clock, tashkentDate } = require("../time");
const { allow, clientIp } = require("../ratelimit");
const log = require("../log");

const needTelegram = (res) => res.status(200).json({ success: false, synced: false, error: "telegram_user_required" });

/** Actions that message the user or store personal data need a signed identity. */
const verifiedOnly = (fn) => (ctx) => (ctx.verified ? fn(ctx) : needTelegram(ctx.res));

const syncMoodle = verifiedOnly(async ({ res, body, user, uid }) => {
  const moodle = body.moodle || {};
  const db = await recordTelemetry({ user, action: "sync_moodle", detail: moodle.fullname || moodle.username || "prefs", moodle, source: "miniapp" });
  return res.status(200).json({ success: Boolean(db), synced: Boolean(db), uid });
});

const syncHemis = verifiedOnly(async ({ res, body, user, uid }) => {
  const hemis = body.hemis || {};
  const db = await recordTelemetry({ user, action: "sync_hemis", detail: hemis.full_name || "hemis", hemis, source: "miniapp" });
  return res.status(200).json({ success: Boolean(db), synced: Boolean(db), uid });
});

/** "Send me a test": the user's real digest plus the state of their settings. */
const testMyAlerts = verifiedOnly(async ({ res, uid }) => {
  const db = await loadDb(true);
  const sub = db.subscriptions[uid];
  const m = db.moodle_users[uid];
  const lang = langOf(db, uid);
  const clk = clock();
  const week = scheduleMonday(clk.nowMs);
  const digest = buildDigest(db, uid, clk, { specials: { week, items: await getSpecials(week).catch(() => []) }, snap: await loadSnapshot() });
  const L = {
    ru: ["✅ <b>Уведомления работают</b>", "Расписание", "не закреплено (выберите себя в Mini App)", "не подключён", "Сводка в", "напоминание о паре за", "мин"],
    uz: ["✅ <b>Bildirişnomalar işlayapti</b>", "Jadval", "biriktirilmagan (Mini App'da õzingizni tanlang)", "ulanmagan", "Xulosa soati", "dars eslatmasi", "daqiqa oldin"],
    en: ["✅ <b>Notifications are working</b>", "Schedule", "not pinned (pick yourself in the Mini App)", "not connected", "Digest at", "class reminder", "min before"],
  }[lang];
  const text = [
    L[0], "",
    `📅 ${L[1]}: ${sub ? `<b>${esc(sub.title || sub.target_id)}</b>` : L[2]}`,
    `🎓 Moodle: ${m && m.token ? `<b>${esc(m.fullname || m.username)}</b>` : L[3]}`,
    `⏰ ${L[4]} <b>${esc((m && m.morning_digest_time) || "07:45")}</b> · ${L[5]} <b>${Number(m && m.lead_time_mins) || 20}</b> ${L[6]}`,
    "", digest.text,
  ].join("\n");
  const r = await sendMessage(uid, text);
  return res.status(200).json({ success: r.ok, has_sub: Boolean(sub), cached_classes: ((sub && sub.cached_events) || []).length, has_moodle: Boolean(m && m.token) });
});

const EXPORT_TEXT = {
  ru: { daily: "На день", weekly: "На неделю (Пн–Сб)", monthly: "На месяц (4 недели)", items: "занятий", more: (n) => `+${n} ещё…`, empty: "На выбранный период занятий не найдено. Выберите другой день или экспорт на неделю.", hint: "Нажмите на файл <code>.ics</code>, чтобы добавить его в календарь Apple, Google или Outlook." },
  uz: { daily: "Kunlik", weekly: "Haftalik (Du–Şa)", monthly: "Oylik (4 hafta)", items: "ta dars", more: (n) => `yana ${n} ta…`, empty: "Tanlangan davr uçun darslar topilmadi. Boşqa kunni yoki haftalik jadvalni tanlab kõring.", hint: "Faylni bosib Apple, Google yoki Outlook kalendariga qõşing." },
  en: { daily: "Daily", weekly: "Weekly (Mon–Sat)", monthly: "Monthly (4 weeks)", items: "classes", more: (n) => `+${n} more…`, empty: "No classes found for this period. Try another day or the weekly export.", hint: "Tap the <code>.ics</code> file to add it to Apple, Google or Outlook Calendar." },
};

const sendScheduleToBot = verifiedOnly(async ({ res, body, user, uid }) => {
  const period = ["daily", "weekly", "monthly"].includes(body.period) ? body.period : "weekly";
  const title = String(body.title || "UWED Schedule").slice(0, 140);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || "") ? body.date : tashkentDate();
  const t = EXPORT_TEXT[body.lang] || EXPORT_TEXT.ru;
  const db = await loadDb();
  const { ics, count, summaryLines } = buildScheduleIcs({
    title, period, baseDateStr: date,
    events: Array.isArray(body.events) ? body.events.slice(0, 200) : [],
    attendingEvents: ((db.users[uid] || {}).attending_events) || [],
  });
  const head = `🏛 <b>UWED Helpdesk — ${t[period]}${period === "daily" ? ` (${date})` : ""}</b>\n👤 <b>${esc(title)}</b>`;
  if (!count) {
    const r = await sendMessage(uid, `${head}\n\nℹ️ ${t.empty}`);
    return res.status(200).json({ success: r.ok, empty: true });
  }
  const rows = [];
  for (const l of summaryLines) if ([...rows, l].join("\n").length < 600) rows.push(l);
  if (count > rows.length) rows.push(`<i>${t.more(count - rows.length)}</i>`);
  const r = await sendDocument(uid, `uwed_${period}_schedule.ics`, ics, {
    caption: `${head} (${count} ${t.items})\n\n${rows.join("\n")}\n\n📥 ${t.hint}`, html: true, mime: "text/calendar; charset=utf-8",
  });
  await recordTelemetry({ user, action: "bot_export_schedule", detail: `${period}:${title}`, source: "miniapp" });
  return res.status(200).json({ success: r.ok, count });
});

const ATTEND_TEXT = {
  ru: ["🔔 <b>Мероприятие добавлено в ваше расписание</b>", "Напомню примерно за 2 часа до начала.", "🔗 Открыть пост"],
  uz: ["🔔 <b>Tadbir jadvalingizga qõşildi</b>", "Boşlanişidan taxminan 2 soat oldin eslataman.", "🔗 Postni oçiş"],
  en: ["🔔 <b>Event added to your schedule</b>", "I will remind you about 2 hours before it starts.", "🔗 Open post"],
};

const toggleAttendance = verifiedOnly(async ({ res, body, user, uid }) => {
  const ev = body.event_attendance || {};
  const db = await recordTelemetry({ user, action: ev.remove ? "unattend_event" : "attend_event", detail: ev.title || ev.id, source: "miniapp", event_attendance: ev });
  const list = (db && db.users[uid] && db.users[uid].attending_events) || [];
  const saved = !ev.remove && list.find((e) => e.id === String(ev.id));
  if (saved) {
    const t = ATTEND_TEXT[langOf(db, uid)];
    // tg_link was validated when saved, so users cannot make the bot send arbitrary links.
    await sendMessage(uid, `${t[0]}\n\n📌 <b>${esc(saved.title)}</b>\n📅 <b>${saved.date}</b> · ⏰ <b>${saved.time}</b>\n📍 ${esc(saved.location)}\n\n<i>${t[1]}</i>`, {
      reply_markup: safeUrl(saved.tg_link) ? { inline_keyboard: [[{ text: t[2], url: saved.tg_link }]] } : undefined,
    });
  }
  return res.status(200).json({ success: Boolean(db), attending_events: list });
});

async function myTickets({ res, uid }) {
  const db = await loadDb();
  return res.status(200).json({ success: true, tickets: uid === "web_anon" ? [] : tickets.ticketsOf(db, uid) });
}

const ticketReply = verifiedOnly(async ({ res, body, uid }) => {
  const text = String(body.text || "").trim();
  if (!text) return res.status(400).json({ success: false, error: "empty" });
  const r = await userReply(uid, String(body.ticket_id || ""), text);
  if (!r) return res.status(404).json({ success: false, error: "not_found" });
  return res.status(200).json({ success: r.ok, tickets: tickets.ticketsOf(r.db, uid) });
});

/** Default action: analytics event(s), feedback, room status, subscription… */
async function track({ req, res, body, verified, user, uid }) {
  const items = (Array.isArray(body.batch) ? body.batch : [body]).slice(0, 40).filter((x) => x && typeof x === "object");
  if (items.some((x) => x.feedback || x.room_report) && !allow(`write:${uid}:${clientIp(req)}`, 12, 60000)) {
    return res.status(429).json({ success: false, error: "too_many_requests" });
  }
  const db = await recordTelemetry(
    items.map((x) => ({
      user,
      action: x.action || "app_event",
      detail: x.detail || "",
      meta: x.meta || {},
      source: x.source === "miniapp_tg" || x.source === "miniapp_web" ? x.source : "miniapp",
      feedback: x.feedback || null,
      room_report: x.room_report || null,
      // Personal data only for a signed Telegram identity.
      subscription: verified ? x.subscription || null : null,
      event_attendance: verified ? x.event_attendance || null : null,
      moodle: verified ? x.moodle || null : null,
      campus_event: verified ? x.campus_event || null : null,
    }))
  );
  const sentFeedback = items.find((x) => x.feedback && x.feedback.message);
  let ticket = null;
  if (db && sentFeedback) {
    ticket = db.feedbacks.find((f) => String(f.uid) === uid) || null;
    if (ticket) await notifyAdmins(ticket, ticket.message).catch((e) => log.warn("ticket.notify_failed", { error: e }));
  }
  return res.status(200).json({
    success: Boolean(db),
    room_reports: db ? publicReports(db.room_reports, Date.now(), uid === "web_anon" ? "" : uid) : {},
    campus_events: db ? visibleEvents(db, false) : [],
    ...(ticket ? { ticket: tickets.forUser(ticket) } : {}),
  });
}

module.exports = {
  sync_moodle: syncMoodle,
  sync_hemis: syncHemis,
  test_my_alerts: testMyAlerts,
  send_schedule_to_bot: sendScheduleToBot,
  toggle_event_attendance: toggleAttendance,
  my_tickets: myTickets,
  ticket_reply: ticketReply,
  track,
};
