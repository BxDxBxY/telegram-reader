"use strict";
const { tr, toNewUz } = require("./l10n");
const { app } = require("./ui");
const { tashkentDate } = require("../time");
const { visibleEvents } = require("../api/public-state");
const { esc, safeUrl } = require("../html");

/** Upcoming events first (soonest on top), then the latest channel posts. */
function campusEvents(db, lang, base, today = tashkentDate()) {
  const t = tr(lang);
  const all = visibleEvents(db, false, today);
  const upcoming = all.filter((e) => e.date && e.date >= today).sort((a, b) => `${a.date} ${a.time || ""}`.localeCompare(`${b.date} ${b.time || ""}`));
  const rest = all.filter((e) => !upcoming.includes(e));
  const lines = [t.eventsTitle, `📡 <i>${db.tracked_channels.map((c) => `@${esc(String(c).replace(/^@/, ""))}`).join(", ")}</i>`, ""];
  for (const ev of [...upcoming, ...rest].slice(0, 7)) {
    const title = toNewUz(ev[`title_${lang}`] || ev.title_uz || ev.title || "", lang);
    const desc = toNewUz(ev[`desc_${lang}`] || ev.desc_uz || "", lang);
    lines.push(`📌 <b>${esc(title.slice(0, 160))}</b>`, `   📅 <code>${esc(ev.date || "")}</code> · ⏰ <code>${esc(ev.time || "")}</code> · 📍 <b>${esc(ev.location || "UWED")}</b>`);
    if (desc) lines.push(`   <i>${esc(desc.slice(0, 140))}</i>`);
    lines.push(`   🔗 <a href="${esc(safeUrl(ev.tg_link) || "https://t.me/uwed_official")}">${esc(ev.channel_name || "Telegram")}</a>`, "");
  }
  return { text: lines.join("\n"), kb: { inline_keyboard: [[{ text: t.openApp, web_app: { url: app(base, lang, "events") } }], [{ text: t.backHomeBtn, callback_data: `m:home:${lang}` }]] } };
}

module.exports = { campusEvents };
