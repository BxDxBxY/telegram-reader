"use strict";
// Feedback as tickets. Stored in db.feedbacks (the original collection), so old
// entries simply become tickets with status "new".
const crypto = require("crypto");
const { tashkentStamp } = require("./time");

const STATUSES = ["new", "in_progress", "answered", "closed"];
const CATEGORIES = ["suggestion", "bug", "question", "schedule", "other"];
const MAX_TICKETS = 500;
const MAX_MESSAGES = 40;

const text = (s, max = 1000) => String(s || "").trim().slice(0, max);

/** Short number that people can quote: "#A7K2Q". */
const shortId = (t) => String(t.id || "").replace(/^fb_/, "").slice(-5).toUpperCase();

function createTicket(db, { uid, name, username, phone, category, rating, message }, nowMs = Date.now()) {
  const body = text(message);
  if (!body) return null;
  const n = Number(rating);
  const ticket = {
    id: `fb_${nowMs.toString(36)}${crypto.randomBytes(3).toString("hex")}`,
    ts: tashkentStamp(nowMs),
    created_ms: nowMs,
    updated_ms: nowMs,
    uid: String(uid),
    name: text(name, 80) || "Anonymous",
    username: text(username, 40),
    phone: text(phone, 80),
    category: CATEGORIES.includes(category) ? category : text(category, 24) || "suggestion",
    rating: n >= 1 && n <= 5 ? Math.round(n) : null,
    message: body,
    status: "new",
    messages: [],
  };
  db.feedbacks.unshift(ticket);
  if (db.feedbacks.length > MAX_TICKETS) {
    // Drop the oldest closed tickets first; open ones are still owed an answer.
    const closed = db.feedbacks.map((t, i) => [t, i]).filter(([t]) => statusOf(t) === "closed").pop();
    db.feedbacks.splice(closed ? closed[1] : db.feedbacks.length - 1, 1);
  }
  return ticket;
}

const statusOf = (t) => (STATUSES.includes(t && t.status) ? t.status : "new");
const findTicket = (db, id) =>
  db.feedbacks.find((t) => t.id === id) || db.feedbacks.find((t) => shortId(t) === String(id || "").replace(/^#/, "").toUpperCase()) || null;

function addMessage(ticket, from, body, nowMs = Date.now()) {
  const clean = text(body, 2000);
  if (!clean) return null;
  const msg = { id: `m_${nowMs.toString(36)}${crypto.randomBytes(2).toString("hex")}`, from, text: clean, ts: tashkentStamp(nowMs) };
  ticket.messages = [...(ticket.messages || []), msg].slice(-MAX_MESSAGES);
  ticket.updated_ms = nowMs;
  if (from === "admin") {
    if (!ticket.first_reply_ms) ticket.first_reply_ms = nowMs;
    ticket.status = "answered";
  } else ticket.status = ticket.first_reply_ms ? "in_progress" : "new"; // the user wrote back: reopen
  return msg;
}

function setStatus(ticket, status, nowMs = Date.now()) {
  if (!STATUSES.includes(status)) return false;
  ticket.status = status;
  ticket.updated_ms = nowMs;
  if (status === "closed") ticket.closed_ms = nowMs;
  else delete ticket.closed_ms;
  return true;
}

/** What the author sees about their own ticket. */
const forUser = (t) => ({
  id: t.id, no: shortId(t), ts: t.ts, category: t.category, rating: t.rating, message: t.message,
  status: statusOf(t), updated_ms: t.updated_ms || t.created_ms || 0,
  messages: (t.messages || []).map(({ from, text: body, ts }) => ({ from, text: body, ts })),
});

const ticketsOf = (db, uid) => db.feedbacks.filter((t) => String(t.uid) === String(uid)).map(forUser);

function analytics(db, nowMs = Date.now()) {
  const list = db.feedbacks;
  const count = (keyOf) => list.reduce((m, t) => { const k = keyOf(t); m[k] = (m[k] || 0) + 1; return m; }, {});
  const rated = list.filter((t) => t.rating);
  const answered = list.filter((t) => t.first_reply_ms && t.created_ms).map((t) => t.first_reply_ms - t.created_ms).sort((a, b) => a - b);
  const open = list.filter((t) => ["new", "in_progress"].includes(statusOf(t)));
  const DAY = 86400000;
  return {
    total: list.length,
    open: open.length,
    overdue: open.filter((t) => t.created_ms && nowMs - (t.updated_ms || t.created_ms) > 2 * DAY).length,
    last_7_days: list.filter((t) => t.created_ms && nowMs - t.created_ms < 7 * DAY).length,
    by_status: { ...Object.fromEntries(STATUSES.map((s) => [s, 0])), ...count(statusOf) },
    by_category: count((t) => t.category || "other"),
    avg_rating: rated.length ? Math.round((rated.reduce((s, t) => s + t.rating, 0) / rated.length) * 10) / 10 : null,
    median_reply_mins: answered.length ? Math.round(answered[Math.floor(answered.length / 2)] / 60000) : null,
  };
}

module.exports = { STATUSES, CATEGORIES, createTicket, findTicket, addMessage, setStatus, statusOf, shortId, forUser, ticketsOf, analytics };
