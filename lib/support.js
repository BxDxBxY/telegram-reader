"use strict";
// Ticket workflow shared by the Mini App, the admin page and the bot.
const { updateDb } = require("./db");
const { sendMessage } = require("./telegram");
const { adminIds } = require("./config");
const { langOf } = require("./alerts");
const tickets = require("./tickets");
const { esc } = require("./html");

const REPLY_TEXT = {
  ru: (no) => [`💬 <b>Ответ на ваше обращение #${no}</b>`, "Чтобы продолжить, ответьте на это сообщение (Reply)."],
  uz: (no) => [`💬 <b>#${no} murojaatingizga javob</b>`, "Davom ettiriş uçun şu xabarga javob yozing (Reply)."],
  en: (no) => [`💬 <b>Reply to your request #${no}</b>`, "To continue, reply to this message."],
};

/** Tell admins about a new ticket or a user's message in it. */
async function notifyAdmins(ticket, body) {
  const no = tickets.shortId(ticket);
  const text = [
    `🎫 <b>#${no}</b> · ${esc(ticket.category)}${ticket.rating ? ` · ${"⭐".repeat(ticket.rating)}` : ""}`,
    `👤 ${esc(ticket.name)} ${esc(ticket.username)}${ticket.phone ? ` · ${esc(ticket.phone)}` : ""}`,
    "", esc(body),
    "", "<i>Ответьте на это сообщение (Reply), чтобы написать автору.</i>",
  ].join("\n");
  const reply_markup = { inline_keyboard: [[{ text: "🛠 В работу", callback_data: `adm:ts:${no}:in_progress` }, { text: "✅ Закрыть", callback_data: `adm:ts:${no}:closed` }]] };
  for (const id of adminIds()) await sendMessage(id, text, { reply_markup });
}

async function replyToTicket(id, text) {
  const { db, result: ticket, ok: saved } = await updateDb((d) => {
    const t = tickets.findTicket(d, id);
    if (t) tickets.addMessage(t, "admin", text);
    return t;
  });
  if (!ticket) return { ok: false, error: "not_found" };
  let delivered = false;
  if (/^\d+$/.test(String(ticket.uid))) {
    const quote = ticket.message.length > 200 ? `${ticket.message.slice(0, 200)}…` : ticket.message;
    const [title, hint] = REPLY_TEXT[langOf(db, ticket.uid)](tickets.shortId(ticket));
    delivered = (await sendMessage(ticket.uid, `${title}\n\n${esc(text)}\n\n<blockquote>${esc(quote)}</blockquote>\n<i>${hint}</i>`)).ok;
  }
  return { ok: saved, delivered, ticket };
}

/** The author writes back. Returns null when the ticket is not theirs. */
async function userReply(uid, id, text) {
  const { db, result: ticket, ok } = await updateDb((d) => {
    const t = tickets.findTicket(d, id);
    if (!t || String(t.uid) !== String(uid)) return null;
    tickets.addMessage(t, "user", text);
    return t;
  });
  if (!ticket) return null;
  if (ok) await notifyAdmins(ticket, text);
  return { ok, db, ticket };
}

async function setTicketStatus(id, status) {
  const { result: ticket, ok: saved } = await updateDb((d) => {
    const t = tickets.findTicket(d, id);
    return t && tickets.setStatus(t, status) ? t : null;
  });
  return { ok: saved && Boolean(ticket), ticket };
}

module.exports = { notifyAdmins, replyToTicket, userReply, setTicketStatus };
