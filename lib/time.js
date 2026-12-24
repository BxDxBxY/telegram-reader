"use strict";
// All schedule maths is done in Asia/Tashkent (UTC+5, no DST). `tashkentNow()`
// returns a Date whose *UTC* getters read as Tashkent wall-clock time.

const TASHKENT_OFFSET_MS = 5 * 3600 * 1000;

const SLOTS = [
  { id: 1, start: "08:30", end: "09:40" },
  { id: 2, start: "09:55", end: "11:05" },
  { id: 3, start: "11:20", end: "12:30" },
  { id: 4, start: "12:45", end: "13:55" },
  { id: 5, start: "14:30", end: "15:40" },
  { id: 6, start: "15:55", end: "17:05" },
  { id: 7, start: "17:20", end: "18:30" },
  { id: 8, start: "18:45", end: "19:55" },
].map((s) => ({ ...s, startMins: hmToMins(s.start), endMins: hmToMins(s.end) }));

const SLOT_BY_ID = new Map(SLOTS.map((s) => [s.id, s]));

function hmToMins(hm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

function minsToHm(mins) {
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

function tashkentNow(nowMs = Date.now()) {
  return new Date(nowMs + TASHKENT_OFFSET_MS);
}

function tashkentDate(nowMs = Date.now()) {
  return tashkentNow(nowMs).toISOString().slice(0, 10);
}

function tashkentStamp(nowMs = Date.now()) {
  return tashkentNow(nowMs).toISOString().replace("T", " ").slice(0, 19);
}

// Everything the schedulers need to know about "now", in one object.
function clock(nowMs = Date.now()) {
  const d = tashkentNow(nowMs);
  return {
    nowMs,
    nowSec: Math.floor(nowMs / 1000),
    day: d.getUTCDay(), // 0=Sun .. 6=Sat
    mins: d.getUTCHours() * 60 + d.getUTCMinutes(),
    date: d.toISOString().slice(0, 10),
    monday: mondayOf(d.toISOString().slice(0, 10)),
  };
}

// Calendar arithmetic on YYYY-MM-DD strings, anchored at UTC midnight so no
// timezone offset can shift the day.
function addDaysIso(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}

function weekdayOf(iso) {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

// Monday of the week containing `iso` (defaults to today in Tashkent).
function mondayOf(iso) {
  let base = iso;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(base || "")) || Number.isNaN(Date.parse(`${base}T00:00:00Z`))) {
    base = tashkentDate();
  }
  const day = weekdayOf(base);
  return addDaysIso(base, day === 0 ? -6 : 1 - day);
}

// Unix seconds -> Tashkent calendar date. HEMIS sends dates as Unix seconds of
// local midnight, which is 19:00 of the *previous* day in UTC.
function unixToTashkentDate(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return "";
  return tashkentDate(n * 1000);
}

function tashkentToMs(isoDate, hm = "00:00") {
  return Date.parse(`${isoDate}T${hm}:00+05:00`);
}

module.exports = {
  TASHKENT_OFFSET_MS,
  SLOTS,
  SLOT_BY_ID,
  hmToMins,
  minsToHm,
  tashkentNow,
  tashkentDate,
  tashkentStamp,
  tashkentToMs,
  clock,
  addDaysIso,
  weekdayOf,
  mondayOf,
  unixToTashkentDate,
};
