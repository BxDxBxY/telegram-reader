"use strict";
// A teacher's (or room's) week at a glance, computed from the timetable. Pure.
const { SLOTS, SLOT_BY_ID, addDaysIso } = require("./time");
const { groupTokens } = require("./text");
const { isExam } = require("./schedule");

const norm = (e) => ({
  d: Number(e.week_day ?? e.d), s: Number(e.slot_id ?? e.s),
  title: String(e.title || e.t || e.lesson_name || "").trim(), room: String(e.room_number || e.r || "").trim(),
  groups: e.groups || e.g || e.grp || "", st: e.study_type || e.st || "", type: e.type || e.ty || "",
});

/**
 * @param week  Monday of the week the events belong to
 * @param clk   clock() of the current moment
 */
function buildProfile(rawEvents, week, clk) {
  const seen = new Set();
  const events = rawEvents.map(norm)
    .filter((e) => e.d >= 1 && e.d <= 6 && SLOT_BY_ID.has(e.s))
    .sort((a, b) => a.d - b.d || a.s - b.s)
    .filter((e) => !seen.has(`${e.d}_${e.s}`) && seen.add(`${e.d}_${e.s}`));

  const groups = new Set();
  const subjects = new Map();
  const rooms = new Map();
  const byDay = Object.fromEntries([1, 2, 3, 4, 5, 6].map((d) => [d, 0]));
  for (const e of events) {
    groupTokens(e.groups).forEach((g) => groups.add(g));
    if (e.title) subjects.set(e.title, (subjects.get(e.title) || 0) + 1);
    if (e.room) rooms.set(e.room, (rooms.get(e.room) || 0) + 1);
    byDay[e.d]++;
  }
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));

  const at = (e) => {
    const slot = SLOT_BY_ID.get(e.s);
    return { date: addDaysIso(week, e.d - 1), day: e.d, slot: e.s, start: slot.start, end: slot.end, title: e.title, room: e.room, exam: isExam(e.st) };
  };
  const isThisWeek = week === clk.monday;
  let now = null;
  let next = null;
  for (const e of events) {
    const slot = SLOT_BY_ID.get(e.s);
    const today = isThisWeek && e.d === clk.day;
    if (today && clk.mins >= slot.startMins && clk.mins < slot.endMins) now = at(e);
    else if (!next && (week > clk.monday || (isThisWeek && (e.d > clk.day && clk.day !== 0 || (today && slot.startMins > clk.mins))))) next = at(e);
  }

  // Gaps between a day's first and last class: the person is most likely on campus.
  const windows = [];
  for (let d = 1; d <= 6; d++) {
    const taken = events.filter((e) => e.d === d).map((e) => e.s);
    if (taken.length < 2) continue;
    for (const s of SLOTS) {
      if (s.id > Math.min(...taken) && s.id < Math.max(...taken) && !taken.includes(s.id)) windows.push({ day: d, slot: s.id, start: s.start, end: s.end });
    }
  }
  const active = Object.values(byDay).filter(Boolean).length;
  const minutes = events.reduce((n, e) => n + SLOT_BY_ID.get(e.s).endMins - SLOT_BY_ID.get(e.s).startMins, 0);
  return {
    week,
    classes: events.length,
    hours: Math.round((minutes / 60) * 10) / 10,
    active_days: active,
    per_day: byDay,
    load: events.length === 0 ? "none" : events.length <= 6 ? "light" : events.length <= 14 ? "normal" : "high",
    groups: [...groups].sort(),
    subjects: top(subjects, 6),
    rooms: top(rooms, 4),
    now,
    next,
    windows,
  };
}

module.exports = { buildProfile };
