"use strict";
// Messages from an admin to one user or to everybody.
const { loadDb, updateDb } = require("./db");
const { adminControlUser } = require("./record");
const { sendMessage, broadcast } = require("./telegram");
const { isTgHtml } = require("./api/tg-html");
const { esc } = require("./html");

/** Admin text may use Telegram markup; if it is not valid markup, send it literally. */
const adminHtml = (text) => (isTgHtml(text) ? text : esc(text));

async function messageUser(uid, text) {
  const r = await sendMessage(uid, `💬 <b>UWED Helpdesk:</b>\n\n${adminHtml(text)}`);
  if (r.ok) await adminControlUser({ target_uid: uid, sent_message: text });
  return r;
}

async function messageEveryone(text, opts) {
  const db = await loadDb(true);
  const all = Object.keys(db.users).filter((id) => /^\d+$/.test(id));
  const ids = all.filter((id) => !db.users[id].blocked && !db.users[id].bot_blocked);
  const r = await broadcast(ids, `📢 <b>UWED Helpdesk:</b>\n\n${adminHtml(text)}`, opts);
  if (r.gone.length) await updateDb((d) => { for (const id of r.gone) if (d.users[id]) d.users[id].bot_blocked = true; });
  return { ...r, skipped: all.length - ids.length };
}

module.exports = { messageUser, messageEveryone };
