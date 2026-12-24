"use strict";
const APP_VERSION = "r12"; // bump to make Telegram drop its cached copy of the page

const app = (base, lang, tab) => `${base}?v=${APP_VERSION}&lang=${lang}${tab ? `&tab=${tab}` : ""}`;

/** Telegram rejects the whole message if one callback exceeds 64 bytes. */
const fits = (data) => Buffer.byteLength(data) <= 64;

// Person IDs may contain ":" ("grp:1-5a-26"), the separator of callback data.
const packId = (id) => String(id).replace(/^grp:/, "grp_");
const unpackId = (id) => String(id).replace(/^grp_/, "grp:");

const ddmm = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || "")) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : String(iso || "—"));

const MAX_TEXT = 3900; // Telegram's 4096 with some headroom

/** Join lines up to the message limit; cutting inside a line could break the HTML. */
function clip(lines, tail = []) {
  const out = [];
  let size = tail.join("\n").length;
  for (const l of lines) {
    if (size + l.length + 1 > MAX_TEXT) { out.push("…"); break; }
    out.push(l);
    size += l.length + 1;
  }
  return [...out, ...tail].join("\n");
}

module.exports = { clip, MAX_TEXT, app, fits, packId, unpackId, ddmm, APP_VERSION };
