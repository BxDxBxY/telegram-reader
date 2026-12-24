"use strict";
const { SLOT_BY_ID, tashkentDate, addDaysIso, weekdayOf, hmToMins, minsToHm } = require("./time");
const { esc } = require("./html");

const escapeText = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");

/** RFC 5545: lines longer than 75 octets must be folded (never inside a UTF-8 character). */
function fold(line) {
  if (Buffer.byteLength(line) <= 75) return line;
  const out = [];
  let cur = "";
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
    }
    cur += ch;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const compactDate = (iso) => iso.replace(/-/g, "");
const compactTime = (hm) => `${hm.replace(":", "")}00`;

/**
 * Calendar file for a weekly timetable.
 * @param period "daily" | "weekly" | "monthly" (4 weekly repeats)
 * @returns { ics, count, summaryLines } - summaryLines are Telegram HTML
 */
function buildScheduleIcs({ title, period = "weekly", baseDateStr, events = [], attendingEvents = [], nowMs = Date.now() }) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(baseDateStr || "") ? baseDateStr : tashkentDate(nowMs);
  const day = weekdayOf(base);
  const monday = addDaysIso(base, day === 0 ? 1 : 1 - day); // on Sunday, export the coming week
  const targetDay = day === 0 ? 1 : day;
  const stamp = new Date(nowMs).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//UWED Helpdesk//Schedule Export 2.0//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(`UWED - ${title}`)}`, "X-WR-TIMEZONE:Asia/Tashkent",
    "BEGIN:VTIMEZONE", "TZID:Asia/Tashkent", "BEGIN:STANDARD", "DTSTART:19700101T000000",
    "TZOFFSETFROM:+0500", "TZOFFSETTO:+0500", "TZNAME:UZT", "END:STANDARD", "END:VTIMEZONE",
  ];
  let count = 0;
  const add = ({ uid, date, start, end, repeat, summary, location, description }) => {
    lines.push(
      "BEGIN:VEVENT", `UID:${uid}@uwed.uz`, `DTSTAMP:${stamp}`,
      `DTSTART;TZID=Asia/Tashkent:${compactDate(date)}T${compactTime(start)}`,
      `DTEND;TZID=Asia/Tashkent:${compactDate(date)}T${compactTime(end)}`,
      ...(repeat ? ["RRULE:FREQ=WEEKLY;COUNT=4"] : []),
      "STATUS:CONFIRMED", `SUMMARY:${escapeText(summary)}`, `LOCATION:${escapeText(location)}`,
      ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
      "END:VEVENT"
    );
    count++;
  };

  const seen = new Set();
  const rows = [];
  for (const ev of events) {
    const d = Number(ev.week_day || ev.d || 0);
    const slot = SLOT_BY_ID.get(Number(ev.slot_id || ev.s || 0));
    if (!d || !slot || (period === "daily" && d !== targetDay) || seen.has(`${d}_${slot.id}`)) continue;
    seen.add(`${d}_${slot.id}`);
    const date = addDaysIso(monday, d - 1);
    const subject = String(ev.title || ev.t || ev.lesson_name || ev.ln || "UWED Class").trim();
    const room = String(ev.room_number || ev.r || "UWED").trim();
    add({
      uid: `uwed-${period}-${d}-${slot.id}-${compactDate(date)}`,
      date, start: slot.start, end: slot.end, repeat: period === "monthly",
      summary: `${subject} (${room})`, location: `UWED Room ${room}`,
      description: [ev.instructor || ev.i, ev.code || ev.c, ev.groups || ev.grp || ev.g, ev.lesson_name || ev.ln].filter(Boolean).join(" | "),
    });
    rows.push([d * 10 + slot.id, `• <code>${slot.start}–${slot.end}</code> <b>${esc(subject)}</b> (${esc(room)})`]);
  }
  for (const ev of attendingEvents || []) {
    if (!ev || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date || "") || (period === "daily" && ev.date !== base)) continue;
    const start = /^\d{2}:\d{2}$/.test(ev.time || "") ? ev.time : "14:00";
    add({
      uid: `uwed-ev-${String(ev.id || count).replace(/[^\w-]/g, "")}`,
      date: ev.date, start, end: minsToHm(Math.min(hmToMins(start) + 60, 23 * 60 + 59)),
      summary: `[EVENT] ${ev.title || ""}`, location: ev.location || "UWED", description: ev.tg_link ? `Telegram: ${ev.tg_link}` : "",
    });
  }
  lines.push("END:VCALENDAR");
  const summaryLines = rows.sort((a, b) => a[0] - b[0]).map((r) => r[1]).slice(0, 10);
  return { ics: lines.map(fold).join("\r\n") + "\r\n", count, summaryLines };
}

module.exports = { buildScheduleIcs, escapeText, fold };
