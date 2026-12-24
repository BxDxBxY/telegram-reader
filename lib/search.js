"use strict";
// Global search over everything the product knows. Pure: works on loaded data.
const { norm, personMatches } = require("./text");

const compact = (s) => norm(s).replace(/ /g, "");

/** Higher is better; 0 = no match. */
function scoreText(text, query) {
  const t = norm(text);
  const q = norm(query);
  if (!q || !t) return 0;
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  if (` ${t}`.includes(` ${q}`)) return 60;
  if (t.includes(q)) return 40;
  const words = q.split(" ");
  return words.length > 1 && words.every((w) => t.includes(w)) ? 30 : 0;
}

function scorePerson(name, query) {
  const s = scoreText(name, query);
  return s || (personMatches(name, query) ? 20 : 0);
}

function scoreRoom(room, query) {
  const q = compact(query);
  const n = compact(room.name || room.room_name);
  const num = compact(room.number || room.room_number);
  if (!q) return 0;
  if (n === q || num === q) return 100;
  if (n.startsWith(q)) return 80;
  // "201" finds B-201, but a single digit would match almost every room.
  return q.length >= 2 && n.includes(q) ? 50 : 0;
}

function top(list, scoreOf, map, limit) {
  return list.map((x) => [scoreOf(x), x]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, limit).map(([score, x]) => ({ ...map(x), score }));
}

function searchAll(query, { snap = {}, students = [], events = [], lostFound = [], lang = "ru" }, limit = 6) {
  const people = [...(snap.students || []), ...students];
  const seen = new Set();
  const uniq = people.filter((p) => p && p.id && !seen.has(String(p.id).toLowerCase()) && seen.add(String(p.id).toLowerCase()));
  const isGroup = (p) => p.is_group || /^grp[:_]/.test(p.id);
  const eventTitle = (e) => e[`title_${lang}`] || e.title_ru || e.title_uz || e.title || "";
  const eventText = (e) => [eventTitle(e), e.title_uz, e.title_ru, e.location, e[`desc_${lang}`] || e.desc_ru].filter(Boolean).join(" ");

  return {
    rooms: top(snap.rooms || [], (r) => scoreRoom(r, query), (r) => ({ id: r.id, name: r.name || r.room_name, type: r.type, building: r.building, floor: r.floor }), limit),
    teachers: top(snap.teachers || [], (t) => scorePerson(t.full_name, query), (t) => ({ id: t.id, name: t.full_name, photo: t.photo || t.image || undefined }), limit),
    groups: top(uniq.filter(isGroup), (g) => scoreText(g.group || g.full_name, query), (g) => ({ id: g.id, name: g.group || g.full_name }), limit),
    students: top(uniq.filter((p) => !isGroup(p)), (s) => scorePerson(s.full_name, query), (s) => ({ id: s.id, name: s.full_name, group: s.group || s.group_name || "" }), limit),
    events: top(events, (e) => Math.max(scoreText(eventTitle(e), query), scoreText(eventText(e), query) / 2), (e) => ({ id: e.id, name: eventTitle(e), date: e.date, time: e.time, location: e.location }), limit),
    lost_found: top(lostFound, (p) => Math.max(scoreText(p.title, query), scoreText(p.desc, query) / 2), (p) => ({ id: p.id, name: p.title, kind: p.kind, place: p.place }), limit),
  };
}

module.exports = { searchAll, scoreText, scoreRoom };
