"use strict";
// Telegram Bot API client: retries on flood control, survives broken markup and
// reports users who blocked the bot. Never throws; returns Telegram's envelope
// ({ ok, result } | { ok: false, error_code, description }).
const { request, sleep, mapLimit } = require("./http");
const { botToken } = require("./config");
const { stripTags } = require("./html");
const log = require("./log");

const MAX_TEXT = 4096;
let http = request; // replaced in tests

async function call(method, payload = {}, { retries = 1, timeoutMs = 10000 } = {}) {
  const token = botToken();
  if (!token) return { ok: false, description: "bot token is not configured" };
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      const r = await http(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs,
      });
      res = r.json() || { ok: false };
    } catch (e) {
      // Do not retry: after a timeout the message may already be delivered.
      log.warn("telegram.network", { method, error: e });
      return { ok: false, description: log.redact(e.message) };
    }
    if (res.ok) return res;
    const wait = res.parameters && res.parameters.retry_after;
    if (res.error_code === 429 && attempt < retries && wait <= 5) {
      await sleep(wait * 1000 + 100);
      continue;
    }
    if (res.error_code === 400 && payload.parse_mode && /can't parse entities/i.test(res.description || "")) {
      log.warn("telegram.bad_markup", { method, description: res.description });
      const { parse_mode: _drop, ...plain } = payload;
      return call(method, { ...plain, text: stripTags(payload.text || "") }, { retries: 0, timeoutMs });
    }
    // "message is not modified" is a normal outcome of pressing the same button twice
    if (res.error_code !== 403 && !/not modified/i.test(res.description || "")) {
      log.warn("telegram.rejected", { method, code: res.error_code, description: res.description });
    }
    return res;
  }
}

/** Split long HTML on line breaks so no part exceeds Telegram's limit. */
function splitText(text, max = MAX_TEXT) {
  if (text.length <= max) return [text];
  const parts = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if (cur && cur.length + line.length + 1 > max) {
      parts.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n${line}` : line.slice(0, max);
  }
  if (cur) parts.push(cur);
  return parts;
}

async function sendMessage(chatId, html, extra = {}) {
  const parts = splitText(html);
  let res = { ok: false };
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const { reply_markup, ...rest } = extra;
    res = await call("sendMessage", {
      chat_id: chatId,
      text: parts[i],
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...rest,
      ...(last && reply_markup ? { reply_markup } : {}),
    });
    if (!res.ok) return res;
  }
  return res;
}

async function sendDocument(chatId, filename, content, { caption = "", html = false, mime = "application/octet-stream", timeoutMs = 20000 } = {}) {
  const token = botToken();
  if (!token) return { ok: false, description: "bot token is not configured" };
  const boundary = `----uwed${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const field = (name, val) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${val}\r\n`);
  const safeName = String(filename).replace(/[\r\n"\\]/g, "_");
  const parts = [field("chat_id", chatId)];
  if (caption) {
    // Telegram limits captions to 1024 visible characters.
    parts.push(field("caption", String(caption).slice(0, 1000)));
    if (html && caption.length <= 1000) parts.push(field("parse_mode", "HTML"));
  }
  parts.push(
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="document"; filename="${safeName}"\r\nContent-Type: ${mime}\r\n\r\n`),
    Buffer.isBuffer(content) ? content : Buffer.from(String(content || "")),
    Buffer.from(`\r\n--${boundary}--\r\n`)
  );
  try {
    const r = await http(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body: Buffer.concat(parts),
      timeoutMs,
    });
    const res = r.json() || { ok: false };
    if (!res.ok) log.warn("telegram.rejected", { method: "sendDocument", code: res.error_code, description: res.description });
    return res;
  } catch (e) {
    log.warn("telegram.network", { method: "sendDocument", error: e });
    return { ok: false, description: log.redact(e.message) };
  }
}

const isGone = (res) => Boolean(res && (res.error_code === 403 || (res.error_code === 400 && /chat not found/i.test(res.description || ""))));

/** Send to many users within Telegram's ~30 msg/s limit and a time budget. */
async function broadcast(chatIds, html, { budgetMs = 45000, perSecond = 25 } = {}) {
  const started = Date.now();
  let delivered = 0;
  const gone = [];
  const attempted = new Set();
  await mapLimit(
    chatIds,
    perSecond,
    async (id) => {
      const t0 = Date.now();
      attempted.add(id);
      const r = await sendMessage(id, html);
      if (r.ok) delivered++;
      else if (isGone(r)) gone.push(id);
      const left = 1000 - (Date.now() - t0); // each of N workers sends at most once a second
      if (left > 0 && chatIds.length > perSecond) await sleep(left);
    },
    () => Date.now() - started > budgetMs
  );
  return { delivered, total: chatIds.length, gone, not_attempted: chatIds.filter((id) => !attempted.has(id)) };
}

module.exports = {
  call,
  sendMessage,
  sendDocument,
  broadcast,
  splitText,
  isGone,
  _setHttp: (fn) => { http = fn || request; },
};
