"use strict";
// Static checks of the Mini App: it has no build step that would catch these.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const PUB = path.join(__dirname, "..", "..", "public");
const read = (f) => fs.readFileSync(path.join(PUB, f), "utf-8");
const html = read("index.html");
const scripts = [...html.matchAll(/<script src="(\/js\/[^"]+)"/g)].map((m) => m[1].slice(1));
const code = Object.fromEntries(scripts.map((f) => [f, read(f)]));
const all = Object.values(code).join("\n");

function loadI18n() {
  const ctx = vm.createContext({ esc: (s) => String(s), toNewUz: (s) => s });
  vm.runInContext(`${code["js/i18n.js"]}\nthis.I18N = I18N;`, ctx);
  return ctx.I18N;
}

test("page and scripts are consistent and parse", () => {
  const files = fs.readdirSync(path.join(PUB, "js")).map((f) => `js/${f}`);
  assert.deepEqual([...scripts].sort(), files.sort(), "every file in public/js is loaded once");
  for (const [f, src] of Object.entries(code)) assert.doesNotThrow(() => new vm.Script(src, { filename: f }));
  // The files share one global scope: a second `let x` would break the whole page.
  assert.doesNotThrow(() => new vm.Script(all));
});

test("no function is declared twice", () => {
  const names = [...all.matchAll(/^(?:async )?function (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});

test("inline handlers call functions that exist", () => {
  for (const [page, js] of [[html, all], [read("admin.html"), read("admin.js")]]) assert.deepEqual(missingHandlers(page, js), []);
});

function missingHandlers(page, js) {
  const missing = new Set();
  for (const m of (page + js).matchAll(/\bon(?:click|change|input|focus|keydown)="([^"]*)"/g)) {
    for (const c of m[1].replace(/\$\{[^}]*\}/g, "0").matchAll(/(?<![.\w])([a-zA-Z_]\w*)\(/g)) {
      const n = c[1];
      if (["if", "setTimeout", "confirm", "Number", "String", "open"].includes(n)) continue;
      if (!new RegExp(`function ${n}\\b|window\\.${n} =|const ${n} = `).test(js)) missing.add(n);
    }
  }
  return [...missing];
}

test("scripts look up only elements that exist", () => {
  assert.deepEqual([...read("admin.js").matchAll(/\$\("([\w-]+)"\)/g)].map((m) => m[1]).filter((id) => !read("admin.html").includes(`id="${id}"`)), []);
  const known = new Set([...(html + all).matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));
  for (const m of all.matchAll(/\.id = "([\w-]+)"/g)) known.add(m[1]);
  const wanted = new Set([...all.matchAll(/getElementById\("([\w-]+)"\)/g)].map((m) => m[1]));
  assert.deepEqual([...wanted].filter((id) => !known.has(id)), []);
});

test("translations exist in all three languages", () => {
  const I18N = loadI18n();
  const shape = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? shape(v, `${p}${k}.`) : [`${p}${k}:${Array.isArray(v) ? `array${v.length}` : typeof v}`])).sort();
  assert.deepEqual(shape(I18N.uz), shape(I18N.ru));
  assert.deepEqual(shape(I18N.en), shape(I18N.ru));
  const used = new Set([...all.matchAll(/(?<![\w./])(?:t|T\(\))\.([a-zA-Z_]\w*)/g)].map((m) => m[1]).filter((k) => !["id", "full_name"].includes(k))); // `t` is also a teacher in two loops
  assert.deepEqual([...used].filter((k) => !(k in I18N.ru)), []);
});

test("all server requests go through api()", () => {
  for (const [f, src] of Object.entries(code)) {
    if (f === "js/core.js") continue;
    for (const m of src.matchAll(/(?<!\w)fetch\(\s*(.{0,30})/g)) assert.match(m[1], /student\.uwed\.uz|^$/, `${f}: use api() instead of fetch()`);
  }
  assert.ok(!/initData: |"X-Tg-Init-Data": tg\.initData \}/.test(Object.entries(code).filter(([f]) => f !== "js/core.js").map((x) => x[1]).join("")));
});

test("external text is escaped before it becomes HTML", () => {
  const fields = "title|name|full_name|fullname|desc|description|text|message|location|place|contact|subject|teacher|instructor|channel_name|username|course|filename|phone|url|fileurl|tg_link|id|code|note|room";
  const raw = new RegExp(`\\$\\{(?:toNewUz\\()?(?!m?t\\.)\\w+\\.(?:${fields})\\b[^}]*\\}`, "g");
  const withoutEscaped = (line) => {
    for (let at; (at = line.search(/\b(?:esc|jsArg|safeHref)\(/)) >= 0; ) {
      let i = line.indexOf("(", at), depth = 0;
      do depth += { "(": 1, ")": -1 }[line[i]] || 0; while (depth && ++i < line.length);
      line = line.slice(0, at) + line.slice(i + 1);
    }
    return line;
  };
  const bad = [];
  for (const [f, src] of [...Object.entries(code), ["admin.js", read("admin.js")]]) {
    src.split("\n").forEach((line, i) => {
      if (!/<[a-z]+[ >]/i.test(line)) return;
      for (const m of withoutEscaped(line).matchAll(raw)) if (!m[0].includes("?")) bad.push(`${f}:${i + 1} ${m[0]}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("page labels carry all three languages", () => {
  const bare = [...html.matchAll(/<\w+([^<>]*)>([^<>]*[А-Яа-яЁё]{2}[^<>]*)</g)]
    .filter((m) => !/data-uz=/.test(m[1]) && !/id="/.test(m[1])).map((m) => m[2].trim()).filter(Boolean);
  assert.deepEqual(bare, []);
  for (const [f, src] of Object.entries(code)) {
    assert.ok(!/(isRu|lang === "ru"\)?) \? ("[^"]*"|`[^`$]*`) : "/.test(src), `${f}: a phrase without English, use inLang()`);
  }
});

test("the week changes on Sunday, in Tashkent time", () => {
  const src = (name, fn) => read(`js/${name}`).match(new RegExp(`function ${fn}\\b[\\s\\S]*?\\n}\\n`))[0];
  const slots = [{ id: 1, start_time: "08:30", end_time: "09:40" }, { id: 8, start_time: "20:00", end_time: "21:10" }];
  const at = (iso) => vm.runInNewContext(`
    const STATE = { slots: ${JSON.stringify(slots)} };
    const T = () => ({ statusOngoing: () => "", statusNext: () => "", statusEnded: () => "", daysShort: [] });
    const getTashkentNow = () => new Date(new Date("${iso}").getTime() + 5 * 3600000);
    ${src("app.js", "detectCurrentSlotAndDay")} ${src("schedule.js", "computeDateForWeekday")}
    const c = detectCurrentSlotAndDay();
    [c.date, c.slot, c.isOngoing, computeDateForWeekday(c.date, 6)].join(" ")`);
  assert.equal(at("2026-12-21T09:00:00+05:00"), "2026-12-21 1 true 2026-12-26");
  assert.equal(at("2026-12-20T09:00:00+05:00"), "2026-12-21 1 false 2026-12-26"); // Sunday morning is not a class
  assert.equal(at("2026-12-20T23:00:00+05:00"), "2026-12-21 1 false 2026-12-26");
  assert.equal(at("2026-12-19T22:00:00+05:00"), "2026-12-21 1 false 2026-12-26"); // Saturday, classes are over
  assert.equal(at("2026-12-18T22:00:00+05:00"), "2026-12-19 1 false 2026-12-19");
});

test("no error is swallowed in silence", () => {
  const dirs = ["../../lib", "../../lib/api", "../../lib/bot", "../../lib/storage", "../../api"].map((d) => path.join(__dirname, d));
  const files = [...dirs.flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith(".js")).map((f) => path.join(d, f)))].map((f) => [f, fs.readFileSync(f, "utf8")]);
  for (const [f, src] of [...Object.entries(code), ...files]) assert.ok(!/catch\s*(\(\w+\))?\s*\{\s*\}/.test(src), `${f}: empty catch`);
});

test("a timetable is linked by name only when the name is unambiguous", async () => {
  const src = (name, fn) => read(`js/${name}`).match(new RegExp(`(?:async )?function ${fn}\\b[\\s\\S]*?\\n}\\n`))[0];
  const link = async (data, name, group) => {
    const out = { pinned: null, toast: 0 };
    const ctx = vm.createContext({
      out, STATE: { lang: "ru" }, console, encodeURIComponent, inLang: (ru) => ru,
      localStorage: { getItem: () => null }, api: async () => ({ data }),
      savePinnedProfile: (kind, id) => { out.pinned = id; }, showToast: () => { out.toast++; },
    });
    vm.runInContext(src("home.js", "normSearchStr") + src("moodle.js", "studentsNamed") + src("moodle.js", "autoLinkStudentFromMoodle"), ctx);
    await ctx.autoLinkStudentFromMoodle(name, group);
    return [out.pinned, out.toast];
  };
  const ali = { id: "1", full_name: "KARIMOV ALI VALIYEVICH" };
  const alisher = { id: "2", full_name: "KARIMOV ALISHER" };
  assert.deepEqual(await link([alisher, ali], "Ali Karimov"), ["1", 0], "not the first result, but the right one");
  assert.deepEqual(await link([alisher], "Ali Karimov"), [null, 0], "a similar name is another person");
  assert.deepEqual(await link([ali, { ...ali, id: "3" }], "Karimov Ali"), [null, 1], "namesakes: the student chooses");
  assert.deepEqual(await link([ali, { ...ali, id: "3" }], "Karimov Ali", "1-5a-26"), ["grp:1-5a-26", 0]);
  assert.deepEqual(await link([], "", "1-5a-26"), ["grp:1-5a-26", 0]);
});

test("search in the app understands every spelling the server does", () => {
  const { norm } = require("../../lib/text");
  const src = read("js/home.js").match(/function normSearchStr\b[\s\S]*?\n}\n/)[0];
  const local = vm.runInNewContext(`${src} normSearchStr`);
  for (const s of ["Şavkat Õrinov", "Shavkat O'rinov", "Shavkat Oʻrinov", "Шавкат Ўринов", "ÇORI ĞANIYEV"]) assert.equal(local(s), norm(s), s);
  assert.equal(local("Şavkat Õrinov"), local("Shavkat Oʻrinov"));
});

test("GPA from Moodle uses percentages and never replaces the student's own scores", () => {
  const { mapGrades } = require("../../lib/moodle");
  const grades = (gradeitems) => mapGrades({ usergrades: [{ gradeitems }] });
  const quiz = { itemname: "Quiz", gradeformatted: "8.00", graderaw: 8, grademin: 0, grademax: 10 };
  const essay = { itemname: "Essay", gradeformatted: "60,00", graderaw: 60, grademax: 100 };
  const pending = { itemname: "Exam", gradeformatted: "-", graderaw: null, grademax: 100 };
  const src = (fn) => read("js/moodle.js").match(new RegExp(`function ${fn}\\b[\\s\\S]*?\\n}\\n`))[0];
  const sync = (courses, before = [], source = null) => {
    const store = { uwed_gpa_source: source };
    const ctx = vm.createContext({
      gpaSubjects: before, inLang: (ru) => ru, saveGpaState() {}, renderGpaTab() {}, safely() {},
      localStorage: { getItem: (k) => store[k], setItem: (k, v) => { store[k] = v; } },
    });
    vm.runInContext(src("coursePercent") + src("syncMoodleGradesToGpa"), ctx);
    ctx.syncMoodleGradesToGpa({ grades: courses });
    return Array.from(ctx.gpaSubjects, (s) => s.score);
  };
  const law = { course: "Law", items: grades([quiz, essay, pending]) };
  assert.deepEqual(sync([law]), [70], "80% and 60%, the pending exam does not count");
  assert.deepEqual(sync([{ course: "Law", items: grades([quiz, { itemtype: "course", gradeformatted: "45", graderaw: 45, grademax: 50 }]) }]), [90], "the course total wins");
  assert.deepEqual(sync([{ course: "Law", items: grades([pending]) }]), [], "nothing graded, nothing shown");
  assert.deepEqual(sync([law], [{ score: 95 }], "manual"), [95]);
  assert.deepEqual(sync([law], [{ score: 95 }], "hemis"), [95]);
  assert.deepEqual(sync([law], [{ score: 10 }], "moodle"), [70], "its own older values are updated");
});
