"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const shape = (v) => (typeof v === "function" ? "fn" : v && typeof v === "object" ? Object.keys(v).sort().map((k) => `${k}:${shape(v[k])}`).join(",") : typeof v);
const tables = {
  "alerts-i18n": require("../../lib/alerts-i18n").T,
  "bot/personal-i18n": require("../../lib/bot/personal-i18n").T,
  "bot/l10n": require("../../lib/bot/l10n").L10N,
  "bot/status": require("../../lib/bot/status").T,
};

for (const [name, t] of Object.entries(tables)) {
  test(`${name}: all languages have the same non-empty texts`, () => {
    for (const lang of ["ru", "en", "uz"]) {
      assert.deepEqual(Object.keys(t[lang]).filter((k) => !(k in t.uz)).concat(Object.keys(t.uz).filter((k) => !(k in t[lang]))), [], lang);
      assert.equal(shape(t[lang]), shape(t.uz), lang);
      for (const [k, v] of Object.entries(t[lang])) assert.ok(v !== "" && v != null, `${lang}.${k}`);
    }
  });
}

test("Uzbek bot texts use the reformed alphabet", () => {
  for (const [name, t] of Object.entries(tables)) {
    const text = JSON.stringify(t.uz, (k, v) => (typeof v === "function" ? String(v) : v)).replace(/https?:\S+|<[^>]+>|callback|\$\{[^}]*\}/g, "");
    assert.doesNotMatch(text, /[OoGg][‘ʻʼ']/, name);
  }
});

test("every command in Telegram's menu exists and is described in all languages", () => {
  const { NAMES, DESCRIPTIONS } = require("../../lib/bot/commands");
  const { knows } = require("../../lib/bot/handler");
  for (const c of NAMES) assert.ok(knows(c), c);
  for (const l of ["ru", "uz", "en"]) assert.equal(DESCRIPTIONS[l].filter(Boolean).length, NAMES.length, l);
});
