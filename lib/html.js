"use strict";
/** Escape text for HTML (both web pages and Telegram parse_mode=HTML). */
function esc(v) {
  return String(v === undefined || v === null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Allow only http(s)/tg links; anything else (javascript:, data:) becomes "". */
function safeUrl(u) {
  const s = String(u || "").trim();
  return /^(https?:\/\/|tg:\/\/)[^\s"'<>]+$/i.test(s) ? s : "";
}

const stripTags = (html) =>
  String(html)
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");

module.exports = { esc, safeUrl, stripTags };
