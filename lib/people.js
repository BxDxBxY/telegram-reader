"use strict";
const { uwedGet } = require("./upstream");
const { personMatches } = require("./text");

const TEACHERS = "/public/timetable/v1/search/teachers";
const STUDENTS = "/public/education/v1/student/search/for-timetable";

/** The university's search matches a single word, so retry a full name word by word. */
async function searchPeople(path, q, lang) {
  if (q.length < 2) return { success: true, data: [] };
  const direct = await uwedGet(path, { search: q }, lang);
  if ((direct.data || []).length || !q.includes(" ")) return direct;
  const words = q.split(/\s+/).filter((w) => w.length >= 2).slice(0, 3);
  const parts = await Promise.all(words.map((w) => uwedGet(path, { search: w }, lang)));
  const byId = new Map();
  for (const p of parts) for (const x of p.data || []) if (x && x.id && personMatches(x.full_name, q)) byId.set(x.id, x);
  return { success: true, data: [...byId.values()], ...(parts.some((p) => p.fallback) ? { fallback: true } : {}) };
}

module.exports = {
  searchTeachers: (q, lang) => searchPeople(TEACHERS, q, lang),
  searchStudents: (q, lang) => searchPeople(STUDENTS, q, lang),
};
