"use strict";
// Personal screens: my schedule, digest, Moodle, HEMIS, notification settings,
// tickets. Each function returns { text, kb }.
const { tr, toNewUz } = require("./l10n");
const { pt } = require("./personal-i18n");
const { app, clip, fits, packId, ddmm } = require("./ui");
const { currentSlot } = require("./rooms");
const { getSchedule, getSpecials, scheduleMonday, isExam } = require("../schedule");
const { buildDigest, examsOf, prefsOf } = require("../alerts");
const { buildProfile } = require("../profile");
const { updateDb } = require("../db");
const { normalizeGrades } = require("../moodle");
const moodle = require("../moodle");
const { applyMoodle } = require("../jobs");
const tickets = require("../tickets");
const { SLOTS, clock, addDaysIso, tashkentStamp } = require("../time");
const { esc } = require("../html");
const log = require("../log");

const btn = (text, mode, lang) => ({ text, callback_data: `m:${mode}:${lang}` });
const open = (text, base, lang, tab) => ({ text, web_app: { url: app(base, lang, tab) } });
const homeRow = (lang) => [btn(pt(lang).home, "home", lang)];
const compact = (e) => ({
  d: Number(e.d ?? e.week_day), s: Number(e.s ?? e.slot_id), t: e.t || e.title || e.lesson_name || "", r: e.r || e.room_number || "",
  i: e.i || e.instructor || "", st: e.st || e.study_type || "", ln: e.ln || e.lesson_name || "",
});

/** One event per slot of a day, in order. */
function dayEvents(events, day) {
  const by = new Map();
  for (const e of events) if (e.d === day && !by.has(e.s)) by.set(e.s, e);
  return SLOTS.filter((s) => by.has(s.id)).map((s) => ({ slot: s, ev: by.get(s.id) }));
}

/** The pinned schedule for the current week: live first, then what we saved. */
async function myWeek(db, uid, lang) {
  const sub = db.subscriptions[uid];
  const hemis = db.hemis_users[uid];
  const week = scheduleMonday();
  const target = sub && sub.target_id
    ? { type: sub.kind === "TEACHER" ? "TEACHER" : "STUDENT", id: String(sub.target_id), title: sub.title }
    : hemis && hemis.group ? { type: "STUDENT", id: `grp:${String(hemis.group).toLowerCase()}`, title: hemis.group } : null;
  if (!target) return { week, title: "", events: [], pinned: false };
  const live = await getSchedule({ ...target, week, lang }).catch((e) => {
    log.warn("bot.schedule_failed", { error: e });
    return { data: [], fallback: true };
  });
  let events = live.data.map(compact);
  const saved = sub && sub.cached_week === week && Array.isArray(sub.cached_events) ? sub.cached_events.map(compact) : [];
  if (live.fallback && saved.length) events = saved;
  return { week, title: target.title, events, pinned: true, target, offline: Boolean(live.fallback) };
}

const roomOf = (e) => (e.r ? ` · 🚪 <b>${esc(e.r)}</b>` : "");

async function today(db, uid, lang, base) {
  const t = pt(lang);
  const names = tr(lang);
  const cur = currentSlot(lang);
  const w = await myWeek(db, uid, lang);
  const kb = {
    inline_keyboard: [
      [btn(t.week, "week", lang), btn(t.digest, "digest", lang)],
      [btn(t.notify, "notify", lang), open(t.app, base, lang, "profile")],
      homeRow(lang),
    ],
  };
  if (!w.pinned) return { text: t.noSchedule, kb };
  const list = dayEvents(w.events, cur.day);
  const lines = [`${t.schedDay} · ${names.daysFull[cur.day]}, ${ddmm(addDaysIso(w.week, cur.day - 1))}`, `👤 <b>${esc(toNewUz(w.title, lang))}</b>`, ""];
  if (!list.length) lines.push(t.noClasses);
  for (const { slot, ev } of list) {
    const now = cur.live && cur.slot === slot.id ? ` 👈 <b>${t.now}</b>` : "";
    lines.push(`<code>${slot.start}–${slot.end}</code> · ${names.pairWord(slot.id)}${now}`, `   ${isExam(ev.st) ? "📝 " : ""}<b>${esc(toNewUz(ev.t || "—", lang))}</b>${roomOf(ev)}`);
    if (ev.i) lines.push(`   👨‍🏫 <i>${esc(toNewUz(ev.i, lang))}</i>`);
    lines.push("");
  }
  const prefs = prefsOf(db, uid);
  const sub = db.subscriptions[uid];
  if (w.offline) lines.push(t.fromCache);
  else if (list.length && sub && sub.notify !== false && prefs.classes) lines.push(t.remind(prefs.lead));
  return { text: clip(lines), kb };
}

async function week(db, uid, lang, base) {
  const t = pt(lang);
  const names = tr(lang);
  const w = await myWeek(db, uid, lang);
  const kb = { inline_keyboard: [[btn(t.today, "today", lang), open(t.app, base, lang, "profile")], homeRow(lang)] };
  if (!w.pinned) return { text: t.noSchedule, kb };
  const lines = [`${t.schedWeek} · ${ddmm(w.week)}–${ddmm(addDaysIso(w.week, 5))}`, `👤 <b>${esc(toNewUz(w.title, lang))}</b>`, ""];
  for (let d = 1; d <= 6; d++) {
    const list = dayEvents(w.events, d);
    lines.push(`<b>📌 ${names.daysFull[d]}</b>`);
    if (!list.length) lines.push(`   <i>${t.noClasses}</i>`);
    for (const { slot, ev } of list) lines.push(`   • <code>${slot.start}</code> ${isExam(ev.st) ? "📝 " : ""}<b>${esc(toNewUz(ev.t || "—", lang))}</b>${ev.r ? ` (${esc(ev.r)})` : ""}`);
    lines.push("");
  }
  return { text: clip(lines, w.offline ? [t.fromCache] : []), kb };
}

async function digest(db, uid, lang, base, snap) {
  const t = pt(lang);
  const wk = scheduleMonday();
  const specials = { week: wk, items: await getSpecials(wk).catch(() => []) };
  return {
    text: buildDigest(db, uid, clock(), { specials, snap }).text,
    kb: { inline_keyboard: [[btn(t.week, "week", lang), btn(t.deadlines, "deadlines", lang)], [btn(t.notify, "notify", lang), open(t.app, base, lang, "profile")], homeRow(lang)] },
  };
}

/** Someone's day: live position, load summary and the list of classes. */
async function person(snap, { code, id, day, lang, base, name = "" }) {
  const names = tr(lang);
  const t = pt(lang);
  const type = code === "T" ? "TEACHER" : "STUDENT";
  const wk = scheduleMonday();
  const res = await getSchedule({ type, id, week: wk, lang });
  const events = res.data.map((e) => ({ ...compact(e), code: e.code, groups: e.groups, sp: e.speciality_names }));
  const known = [...(snap.teachers || []), ...(snap.students || [])].find((x) => x.id === id);
  const label = (known && (known.group || known.full_name)) || name || (type === "TEACHER" ? (events.find((e) => e.i) || {}).i || names.teacherWord : names.studentWord);
  const cur = currentSlot(lang);
  const p = buildProfile(res.data, wk, clock());

  const lines = [`👤 <b>${esc(toNewUz(label, lang))}</b>`];
  if (p.now) lines.push(names.radarBusy(p.now.slot, p.now.end, esc(p.now.room || "?"), esc(p.now.title || "—")));
  else if (p.next && cur.today && p.next.day === cur.day) lines.push(names.radarFreeNext(p.next.slot, p.next.start, esc(p.next.room || "?"), esc(p.next.title || "—")));
  else lines.push(names.radarDone);
  if (type === "TEACHER" && p.classes) lines.push(`📊 ${t.profile}: <b>${p.classes}</b> ${t.profileClasses} · ${p.active_days} ${t.profileDays}`);
  lines.push("", `📅 <b>${names.daysFull[day]}</b>, ${ddmm(addDaysIso(wk, day - 1))}`, "");
  const list = new Map(dayEvents(events, day).map((x) => [x.slot.id, x.ev]));
  if (!list.size) lines.push(t.noClasses);
  for (const s of SLOTS) {
    const ev = list.get(s.id);
    if (!ev) continue;
    const now = cur.live && day === cur.day && s.id === cur.slot ? " 👈" : "";
    const st = String(ev.st).toUpperCase();
    const badge = isExam(st) ? "📝 " : { CONSULTATION: "💬 ", EVENTS: "🔔 ", CLUB: "⭐️ " }[st] || "📘 ";
    const meta = [ev.r && `🚪 <code>${esc(ev.r)}</code>`, type === "TEACHER" ? esc(ev.groups || "") : esc(toNewUz(ev.i, lang)), esc(ev.code || "")].filter(Boolean).join(" · ");
    lines.push(`<code>${s.start}–${s.end}</code> (${names.pairWord(s.id)})${now}`, `   ${badge}<b>${esc(toNewUz(ev.t || "—", lang))}</b>`);
    if (meta) lines.push(`   ${meta}`);
  }
  const gaps = p.windows.filter((w) => w.day === day);
  if (type === "TEACHER" && gaps.length) lines.push("", `☕ ${t.profileFree}: ${gaps.map((g) => `${g.start}–${g.end}`).join(", ")}`);
  if (res.fallback) lines.push("", t.fromCache);

  const pid = packId(id);
  const action = (text, data) => (fits(data) ? [{ text, callback_data: data }] : null);
  return {
    label: toNewUz(label, lang),
    text: clip(lines),
    kb: {
      inline_keyboard: [
        [1, 2, 3, 4, 5, 6].map((d) => ({ text: `${day === d ? "✓" : ""}${names.daysShort[d]}`, callback_data: `p:${lang}:${code}:${pid}:${d}` })).filter((b) => fits(b.callback_data)),
        action(names.subBtn, `sub:${lang}:${code}:${pid}`),
        action(names.icsBtn, `ics:${lang}:${code}:${pid}`),
        homeRow(lang),
      ].filter((r) => r && r.length),
    },
  };
}

// ---------- Moodle ----------

function moodleLoginView(lang, base, text) {
  const t = pt(lang);
  return { text: text || t.moodleNone, kb: { inline_keyboard: [[open(t.moodleLogin, base, lang, "moodle")], homeRow(lang)] } };
}

/** Fresh Moodle data for the screen (also stored), or the saved copy. */
async function moodleFor(db, uid) {
  const rec = db.moodle_users[uid];
  if (!rec || !rec.token || rec.token_invalid) return { rec, state: rec && rec.token_invalid ? "expired" : "none" };
  const fresh = await moodle.fetchAccount(rec.token, { sinceDays: 1 });
  const r = await updateDb((d) => {
    const cur = d.moodle_users[uid];
    if (cur && cur.token === rec.token) applyMoodle(cur, fresh, Date.now());
  });
  const now = r.db.moodle_users[uid] || rec;
  return { rec: now, state: now.token_invalid ? "expired" : fresh.ok ? "ok" : "stale" };
}

async function moodleHome(db, uid, lang, base) {
  const t = pt(lang);
  const rec = db.moodle_users[uid];
  if (!rec || !rec.token) return moodleLoginView(lang, base);
  if (rec.token_invalid) return moodleLoginView(lang, base, t.moodleExpired);
  const nowSec = Date.now() / 1000;
  return {
    text: [
      t.moodleHead, "",
      `👤 ${t.student}: <b>${esc(rec.fullname || "—")}</b>${rec.username ? ` (<code>${esc(rec.username)}</code>)` : ""}`,
      `📚 ${t.courses}: <b>${(rec.courses || []).length}</b>`,
      `⏳ ${t.nearDeadlines}: <b>${(rec.deadlines || []).filter((d) => d && d.time > nowSec).length}</b>`,
    ].join("\n"),
    kb: {
      inline_keyboard: [
        [btn(t.deadlines, "deadlines", lang), btn(t.grades, "grades", lang)],
        [btn(t.today, "today", lang), btn(t.notify, "notify", lang)],
        [open(t.app, base, lang, "moodle"), btn(t.moodleOut, "mlogout", lang)],
        homeRow(lang),
      ],
    },
  };
}

async function deadlines(db, uid, lang, base) {
  const t = pt(lang);
  const { rec, state } = await moodleFor(db, uid);
  if (state === "none" || state === "expired") return moodleLoginView(lang, base, state === "expired" ? t.moodleExpired : "");
  const nowSec = Math.floor(Date.now() / 1000);
  const list = (rec.deadlines || []).filter((d) => d && d.time >= nowSec - 86400).slice(0, 15);
  const lines = [t.dlHead, ""];
  if (!list.length) lines.push(t.dlNone);
  for (const d of list) {
    const left = d.time - nowSec;
    const stamp = tashkentStamp(d.time * 1000);
    const rest = left < 0 ? t.dlPast : t.left(Math.floor(left / 86400), Math.floor((left % 86400) / 3600), Math.floor((left % 3600) / 60));
    lines.push(`${left < 0 ? "⚪️" : left < 86400 ? "🔴" : left < 3 * 86400 ? "🟡" : "🟢"} <b>${esc(d.name)}</b>`);
    if (d.course) lines.push(`   📚 <i>${esc(d.course)}</i>`);
    lines.push(`   ⏰ <code>${ddmm(stamp)} ${stamp.slice(11, 16)}</code> — ${rest}`, "");
  }
  return {
    text: clip(lines, state === "stale" ? [t.stale] : []),
    kb: { inline_keyboard: [[btn(t.grades, "grades", lang), btn(t.refresh, "deadlines", lang)], [btn("← Moodle", "moodle", lang)]] },
  };
}

async function grades(db, uid, lang, base) {
  const t = pt(lang);
  const { rec, state } = await moodleFor(db, uid);
  if (state === "none" || state === "expired") return moodleLoginView(lang, base, state === "expired" ? t.moodleExpired : "");
  const byCourse = new Map();
  for (const g of normalizeGrades(rec.grades)) byCourse.set(g.course, [...(byCourse.get(g.course) || []), g]);
  const lines = [t.grHead, ""];
  if (!byCourse.size) lines.push(t.grNone);
  for (const [course, items] of byCourse) {
    lines.push(`📖 <b>${esc(course)}</b>`);
    const scored = items.filter((x) => x.score && !["-", "—"].includes(x.score));
    for (const it of (scored.length ? scored : items).slice(0, 6)) lines.push(`  • ${esc(it.item)}: ${scored.length ? `<b>${esc(it.score)}</b>` : `<i>${t.grPending}</i>`}`);
    lines.push("");
  }
  return {
    text: clip(lines, state === "stale" ? [t.stale] : []),
    kb: {
      inline_keyboard: [
        [{ text: t.grOpen, url: "https://moodle.uwed.uz/grade/report/overview/index.php" }],
        [btn(t.deadlines, "deadlines", lang), btn(t.refresh, "grades", lang)],
        [btn("← Moodle", "moodle", lang)],
      ],
    },
  };
}

// ---------- HEMIS (summary synced from the Mini App) ----------

const money = (n) => (n != null && Number.isFinite(Number(n)) ? Number(n).toLocaleString("ru-RU") : "—");
const gpaText = (n) => (n != null && Number.isFinite(Number(n)) ? Number(n).toFixed(2) : "—");

function hemisView(lang, base, lines, rec, tab = "gpa") {
  const t = pt(lang);
  const tail = rec && rec.updated_at ? ["", t.updated(esc(String(rec.updated_at).slice(0, 16)))] : [];
  return { text: clip(lines, tail), kb: { inline_keyboard: [[open(t.hemisOpen, base, lang, tab)], homeRow(lang)] } };
}

const hemisSections = {
  hemis(h, t) {
    const a = h.attendance || {};
    return [
      t.hemisHead, "", `👤 <b>${esc(h.full_name || "—")}</b>`,
      h.group && `👥 ${t.group}: <b>${esc(h.group)}</b>`, h.faculty && `🎓 ${t.faculty}: ${esc(h.faculty)}`,
      `📊 ${t.gpa}: <b>${gpaText(h.gpa)}</b> / 5.0`,
      h.attendance && `📉 ${t.absences}: <b>${Number(a.total_hours) || 0} ${t.hours}</b> (${t.unexcused}: ${Number(a.unexcused_hours) || 0})`,
      `📝 ${t.exams}: <b>${(h.exams || []).length}</b> · 📄 ${t.documents}: <b>${(h.documents || []).length}</b>`,
      h.contract && `💳 ${t.contract}: ${money(h.contract.paid)} / ${money(h.contract.total ?? h.contract.summa)}`,
    ].filter(Boolean);
  },
  nb(h, t) {
    const a = h.attendance;
    if (!a) return [`📉 <b>${t.absences}</b>`, "", t.noData];
    return [`📉 <b>${t.absences} (HEMIS)</b>`, "", `• ${t.total}: <b>${Number(a.total_hours) || 0} ${t.hours}</b>`, `• ${t.excused}: <b>${Number(a.excused_hours) || 0} ${t.hours}</b>`, `• ${t.unexcused}: <b>${Number(a.unexcused_hours) || 0} ${t.hours}</b>`, `• ${t.records}: <b>${Number(a.records_count) || 0}</b>`];
  },
  gpa(h, t) {
    const rows = (h.gpa_list || []).map((g) => `• ${esc(g.year || "—")}${g.level ? ` (${esc(g.level)})` : ""}: <b>${gpaText(g.gpa)}</b>`);
    return [`📊 <b>${t.gpa} (HEMIS): ${gpaText(h.gpa)}</b> / 5.0`, ...(h.period ? [`📅 ${esc(h.period)}`] : []), ...(rows.length ? ["", ...rows] : [])];
  },
  contract(h, t) {
    const c = h.contract;
    if (!c) return [`💳 <b>${t.contract}</b>`, "", t.noData];
    return [`💳 <b>${t.contract} (HEMIS)</b>`, "", `• ${t.total}: <b>${money(c.total ?? c.summa)}</b>`, `• ${t.paid}: <b>${money(c.paid)}</b>`, `• ${t.debt}: <b>${money(c.debt)}</b>`];
  },
};

function hemis(db, uid, lang, base, section = "hemis") {
  const h = db.hemis_users[uid];
  const t = pt(lang);
  if (!h) return hemisView(lang, base, [t.hemisNone]);
  return hemisView(lang, base, hemisSections[section](h, t), h, section === "nb" ? "profile" : "gpa");
}

async function exams(db, uid, lang, base, snap) {
  const t = pt(lang);
  const wk = scheduleMonday();
  const specials = { week: wk, items: await getSpecials(wk).catch(() => []) };
  const list = examsOf(db, uid, specials, snap).filter((e) => e.sec * 1000 > Date.now() - 3 * 3600 * 1000).slice(0, 15);
  if (!list.length) return hemisView(lang, base, [t.examsNone]);
  const lines = [`📝 <b>${t.exams}</b>`, ""];
  for (const e of list) {
    lines.push(`• <code>${ddmm(e.date)} ${esc(e.time)}</code> <b>${esc(toNewUz(e.title || "—", lang))}</b>${roomOf({ r: e.room })}`);
    if (e.teacher) lines.push(`   👨‍🏫 <i>${esc(toNewUz(e.teacher, lang))}</i>`);
  }
  return hemisView(lang, base, lines);
}

// ---------- settings and tickets ----------

function settings(db, uid, lang) {
  const t = pt(lang);
  const p = prefsOf(db, uid);
  const row = (label, on, extra, field) => [{ text: `${on ? "✅" : "⚪️"} ${label}: ${on ? extra || t.on : t.off}`, callback_data: `m:tgl:${field}:${lang}` }];
  return {
    text: t.setHead,
    kb: {
      inline_keyboard: [
        row(t.setClasses, p.classes, `${p.lead} ${t.min}`, "classes"),
        row(t.setDigest, p.digest, p.digestAt, "digest"),
        row(t.setDeadlines, p.deadlines, "", "deadlines"),
        row(t.setGrades, p.grades, "", "grades"),
        homeRow(lang),
      ],
    },
  };
}

/** Patch for recordTelemetry({ moodle }) after a button press, or null. */
function toggled(db, uid, field) {
  const p = prefsOf(db, uid);
  // Classes cycle: off -> 20 min -> 30 min -> off. Digest: off -> 07:45 -> 07:00 -> off.
  const next = {
    classes: () => (!p.classes ? { notify_classes: true, lead_time_mins: 20 } : p.lead < 30 ? { lead_time_mins: 30 } : { notify_classes: false }),
    digest: () => (!p.digest ? { morning_digest: true, morning_digest_time: "07:45" } : p.digestAt !== "07:00" ? { morning_digest_time: "07:00" } : { morning_digest: false }),
    deadlines: () => ({ notify_deadlines: !p.deadlines }),
    grades: () => ({ notify_grades: !p.grades }),
  };
  return Object.prototype.hasOwnProperty.call(next, field) ? { update_prefs: true, ...next[field]() } : null;
}

function myTickets(db, uid, lang) {
  const t = pt(lang);
  const list = tickets.ticketsOf(db, uid).slice(0, 8);
  const kb = { inline_keyboard: [homeRow(lang)] };
  if (!list.length) return { text: `${t.myTickets}\n\n${t.ticketsNone}`, kb };
  const lines = [t.myTickets, ""];
  for (const x of list) {
    lines.push(`<b>#${x.no}</b> · ${t.status[x.status]} · <code>${ddmm(x.ts)}</code>`, `   ${esc(x.message.slice(0, 160))}`);
    const last = x.messages[x.messages.length - 1];
    if (last) lines.push(`   ${last.from === "admin" ? "💬" : "👤"} <i>${esc(last.text.slice(0, 200))}</i>`);
    lines.push("");
  }
  return { text: clip(lines), kb };
}

module.exports = { myWeek, today, week, digest, person, moodleHome, moodleLoginView, deadlines, grades, hemis, exams, settings, toggled, myTickets };
