"use strict";
/** Common headers. Personal answers must never be cached by the CDN. */
function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Tg-Init-Data, X-Launch-Token, X-Admin-Key, X-Uwed-Client");
}
const noStore = (res) => res.setHeader("Cache-Control", "no-store");

module.exports = { setCors, noStore };
