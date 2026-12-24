"use strict";
// Text matching for names, groups and searches (Uzbek Latin/Cyrillic, Russian).

const CYR = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
  ў: "o", қ: "q", ғ: "g", ҳ: "h",
};
// The app displays Uzbek in the reformed alphabet, so users may type it too.
const REFORMED = { õ: "o", ğ: "g", ş: "sh", ç: "ch" };

const translit = (s) => Array.from(String(s || "").toLowerCase(), (c) => CYR[c] ?? REFORMED[c] ?? c).join("");

function norm(s) {
  return translit(s)
    .replace(/[ʻʼ‘’'`´]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Every query word must match a name word: prefix/substring, or an initial. */
function personMatches(fullName, query) {
  const q = norm(query);
  const n = norm(fullName);
  if (!q) return true;
  if (!n) return false;
  if (n.includes(q)) return true;
  const words = n.split(" ");
  return q.split(" ").every((qt) =>
    words.some((nt) => nt.includes(qt) || (nt.length <= 2 && qt.startsWith(nt)) || (qt.length === 1 && nt.startsWith(qt)))
  );
}

/** Same person in two feeds that differ in spacing, apostrophes or patronymic. */
function samePerson(a, b) {
  const x = norm(a).split(" ").filter(Boolean);
  const y = norm(b).split(" ").filter(Boolean);
  if (!x.length || !y.length) return false;
  if (x.length < 2 || y.length < 2) return x[0] === y[0] && x.length === y.length;
  return x[0] === y[0] && x[1] === y[1];
}

/** '"1-5a-26","0-RI-2026"' -> ["1-5a-26", "0-ri-2026"] */
function groupTokens(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/^grp[:_]/, "")
    .replace(/(guruh|группа|group):?/g, " ")
    .split(/[\s",;]+/)
    .filter(Boolean);
}

/** Exact token match: "1-1a-24" must not match "11-1a-24". */
function groupsOverlap(a, b) {
  const set = new Set(groupTokens(a));
  return groupTokens(b).some((g) => set.has(g));
}

module.exports = { norm, translit, personMatches, samePerson, groupTokens, groupsOverlap };
