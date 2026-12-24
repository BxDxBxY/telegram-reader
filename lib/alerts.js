"use strict";
// Proactive notifications.
//
// planAlerts() is pure: given the database and the clock it returns what should
// be sent now, each with a `commit()` that records it as sent. dispatchAlerts()
// sends them and saves progress in batches, so a function that is killed half
// way repeats at most one batch instead of re-sending everything.
//
// Schedulers are not punctual (GitHub's cron can be hours late), so every rule
// has a catch-up window and an "already sent" key rather than an exact minute.
const { esc, safeUrl } = require("./html");
const { SLOTS, SLOT_BY_ID, hmToMins, tashkentToMs, tashkentStamp, addDaysIso } = require("./time");
const { diffGrades, normalizeGrades } = require("./moodle");
const { texts } = require("./alerts-i18n");
const { isExam, matchSpecials } = require("./schedule");

const DAY_SEC = 86400;
const DIGEST_CATCH_UP_MINS = 180;
const KEEP_KEYS_SEC = 21 * DAY_SEC;
// At night only what cannot wait is sent; the rest comes after seven.
const isNight = (mins) => mins >= 23 * 60 || mins < 7 * 60;

const chatOf = (rec) => {
  const id = String((rec && (rec.chat_id || rec.uid)) || "");
  return /^\d+$/.test(id) ? id : null;
};

function langOf(db, uid) {
  const u = db.users[uid] || {};
  const s = db.subscriptions[uid] || {};
  const l = u.preferred_lang || s.lang || String(u.language_code || "").slice(0, 2);
  return ["uz", "ru", "en"].includes(l) ? l : "ru";
}

/** Notification settings live in moodle_users for historical reasons, even for users without Moodle. */
function prefsOf(db, uid) {
  const m = db.moodle_users[uid] || {};
  return {
    classes: m.notify_classes !== false,
    deadlines: m.notify_deadlines !== false,
    grades: m.notify_grades !== false,
    digest: m.morning_digest !== false,
    digestAt: /^\d{2}:\d{2}$/.test(m.morning_digest_time || "") ? m.morning_digest_time : "07:45",
    lead: Math.max(5, Math.min(60, Number(m.lead_time_mins) || 20)),
  };
}

const isReachable = (db, uid) => {
  const u = db.users[uid];
  return !(u && (u.blocked || u.bot_blocked));
};

const eventText = (e) => ({ title: e.t || e.title || "", room: e.r || e.room_number || "", teacher: e.i || e.instructor || "", st: e.st || e.study_type || "" });

/**
 * Classes of a subscription on `date`, from its cached week. A cache from an
 * older week is only trusted for one week: beyond that it is likely holidays
 * or a new term, and wrong reminders are worse than none.
 */
function classesOn(sub, date, monday) {
  if (!sub || !Array.isArray(sub.cached_events)) return [];
  const week = sub.cached_week || monday;
  if (week !== monday && week !== addDaysIso(monday, -7)) return [];
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  const seen = new Set();
  return sub.cached_events
    .filter((e) => Number(e.d) === day && SLOT_BY_ID.has(Number(e.s)))
    .filter((e) => week === monday || !isExam(e.st)) // last week's exam is over
    .map((e) => ({ slot: SLOT_BY_ID.get(Number(e.s)), ...eventText(e) }))
    .sort((a, b) => a.slot.id - b.slot.id)
    .filter((c) => !seen.has(c.slot.id) && seen.add(c.slot.id));
}

/** Exams of a user from HEMIS and from the room timetable, without duplicates. */
function examsOf(db, uid, specials, snap) {
  const out = [];
  const sub = db.subscriptions[uid];
  if (sub && sub.target_id && specials && specials.items) {
    const type = sub.kind === "TEACHER" ? "TEACHER" : "STUDENT";
    const mine = matchSpecials(specials.items, { type, id: String(sub.target_id), events: (sub.cached_groups || []).map((groups) => ({ groups })), snap });
    for (const e of mine) {
      const slot = SLOT_BY_ID.get(Number(e.slot_id));
      if (!isExam(e.study_type) || !slot) continue;
      out.push({ title: e.title, date: addDaysIso(specials.week, Number(e.week_day) - 1), time: slot.start, room: e.room_number, teacher: e.instructor });
    }
  }
  for (const ex of (db.hemis_users[uid] || {}).exams || []) {
    if (!ex || !/^\d{4}-\d{2}-\d{2}$/.test(String(ex.date))) continue;
    const time = /^\d{1,2}:\d{2}/.test(String(ex.time || "")) ? String(ex.time).slice(0, 5).padStart(5, "0") : "";
    const mins = hmToMins(time || "09:00");
    const dup = out.some((o) => o.date === ex.date && (!time || Math.abs(hmToMins(o.time) - mins) <= 90));
    if (!dup) out.push({ title: ex.subject, date: ex.date, time: time || "09:00", room: ex.room, teacher: ex.teacher });
  }
  return out
    .map((e) => ({ ...e, sec: Math.floor(tashkentToMs(e.date, e.time) / 1000) }))
    .filter((e) => Number.isFinite(e.sec))
    .sort((a, b) => a.sec - b.sec);
}

/** Gaps of one or more slots between two classes of the same day. */
function freeWindows(classes) {
  const out = [];
  for (let i = 1; i < classes.length; i++) {
    const a = classes[i - 1].slot;
    const b = classes[i].slot;
    if (b.id - a.id > 1) out.push(`${a.end}–${b.start}`);
  }
  return out;
}

const dayMonth = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const limited = (rows, max, t) => (rows.length > max ? [...rows.slice(0, max), t.more(rows.length - max)] : rows);

/** The unified daily summary. Also used by the bot's /digest command. */
function buildDigest(db, uid, clk, { specials, snap } = {}) {
  const t = texts(langOf(db, uid));
  const sub = db.subscriptions[uid];
  const prefs = prefsOf(db, uid);
  const classes = classesOn(sub, clk.date, clk.monday);
  const deadlines = ((db.moodle_users[uid] || {}).deadlines || []).filter((d) => d && d.time > clk.nowSec && d.time - clk.nowSec <= 2 * DAY_SEC);
  const exams = examsOf(db, uid, specials, snap).filter((e) => e.sec > clk.nowSec && e.sec - clk.nowSec <= 3 * DAY_SEC);
  const events = ((db.users[uid] || {}).attending_events || []).filter((e) => e && e.date === clk.date);

  const blocks = [t.digestTitle(dayMonth(clk.date))];
  if (classes.length) {
    const rows = classes.map((c) => `• <code>${c.slot.start}–${c.slot.end}</code> ${isExam(c.st) ? "📝 " : ""}<b>${esc(c.title || t.lesson)}</b>${c.room ? ` · ${esc(c.room)}` : ""}`);
    const windows = freeWindows(classes);
    blocks.push([t.digestClasses, ...rows, ...(windows.length ? [t.digestWindows(windows.join(", "))] : [])].join("\n"));
  } else blocks.push(sub ? t.noClasses : t.noSchedule);
  if (exams.length) {
    blocks.push([t.digestExams, ...limited(exams.map((e) => `• <code>${dayMonth(e.date)} ${e.time}</code> <b>${esc(e.title || t.exam)}</b>${e.room ? ` · ${esc(e.room)}` : ""}`), 5, t)].join("\n"));
  }
  if (deadlines.length) {
    blocks.push([t.digestDeadlines, ...limited(deadlines.map((d) => `• <code>${tashkentStamp(d.time * 1000).slice(8, 10)}.${tashkentStamp(d.time * 1000).slice(5, 7)} ${tashkentStamp(d.time * 1000).slice(11, 16)}</code> <b>${esc(d.name || t.task)}</b>${d.course ? ` · ${esc(d.course)}` : ""}`), 5, t)].join("\n"));
  }
  if (events.length) {
    blocks.push([t.digestEvents, ...limited(events.map((e) => `• <code>${esc(e.time || "")}</code> <b>${esc(e.title)}</b>${e.location ? ` · ${esc(e.location)}` : ""}`), 5, t)].join("\n"));
  }
  if (classes.length && prefs.classes) blocks.push(t.digestFooter(prefs.lead));
  return { text: blocks.join("\n\n"), hasContent: Boolean(classes.length || exams.length || deadlines.length || events.length) };
}

const when = (t, secs) => (secs < 5400 ? t.minutes(Math.max(1, Math.round(secs / 60))) : t.hours(Math.round(secs / 3600)));

function pruneKeys(map, nowSec) {
  for (const [k, ts] of Object.entries(map || {})) {
    if (typeof ts === "number" && nowSec - ts > KEEP_KEYS_SEC) delete map[k];
  }
}

const sentMap = (rec, field) => (rec[field] && typeof rec[field] === "object" ? rec[field] : (rec[field] = {}));

/** Everything due right now, most time-critical first. */
function planAlerts(db, clk, { specials = null, snap = {} } = {}) {
  const plan = [];
  const night = isNight(clk.mins);
  const add = (prio, uid, chatId, kind, text, commit, buttons) =>
    plan.push({ prio, uid, chatId, kind, text, commit, reply_markup: buttons ? { inline_keyboard: [buttons] } : undefined });
  const link = (text, url) => (safeUrl(url) ? [{ text, url: safeUrl(url) }] : undefined);

  const uids = new Set([...Object.keys(db.subscriptions), ...Object.keys(db.moodle_users), ...Object.keys(db.hemis_users)]);
  for (const [uid, u] of Object.entries(db.users)) if (u && Array.isArray(u.attending_events) && u.attending_events.length) uids.add(uid);

  for (const uid of uids) {
    const sub = db.subscriptions[uid];
    const moodle = db.moodle_users[uid];
    const hemis = db.hemis_users[uid];
    const user = db.users[uid];
    const chatId = chatOf(sub) || chatOf(moodle) || chatOf(hemis) || chatOf({ uid });
    if (!chatId || !isReachable(db, uid) || !isReachable(db, chatId)) continue;
    const t = texts(langOf(db, uid));
    const prefs = prefsOf(db, uid);
    const subOn = Boolean(sub && sub.notify !== false);

    // Classes: any time from `lead` minutes before the start until the start.
    if (subOn && prefs.classes) {
      for (const c of classesOn(sub, clk.date, clk.monday)) {
        const diff = c.slot.startMins - clk.mins;
        const key = `${clk.date}_slot_${c.slot.id}`;
        if (diff < 1 || diff > prefs.lead + 2 || sub.last_notified_slot === key || isExam(c.st)) continue;
        const lines = [
          t.classTitle(t.minutes(diff)), "",
          `📚 <b>${esc(c.title || t.lesson)}</b>`,
          `🚪 ${t.room}: <b>${esc(c.room || "—")}</b>`,
          ...(c.teacher ? [`👨‍🏫 ${t.teacher}: <i>${esc(c.teacher)}</i>`] : []),
          `⏰ <code>${c.slot.start}–${c.slot.end}</code> (${t.pair(c.slot.id)})`,
        ];
        add(0, uid, chatId, "class", lines.join("\n"), () => { sub.last_notified_slot = key; });
      }
    }

    // Exams: a day before and ~2 hours before.
    const examHolder = sub || hemis;
    if (examHolder && (!sub || sub.notify !== false)) {
      const sent = sentMap(examHolder, "notified_exams");
      pruneKeys(sent, clk.nowSec);
      for (const e of examsOf(db, uid, specials, snap)) {
        const left = e.sec - clk.nowSec;
        if (left <= 0 || left > 26 * 3600) continue;
        const key = `${e.date}_${e.time}_${left <= 3 * 3600 ? "2h" : "24h"}`;
        if (sent[key] || (night && left > 3 * 3600)) continue;
        const lines = [
          t.examTitle(when(t, left)), "",
          `📚 <b>${esc(e.title || t.exam)}</b>`,
          `📅 <code>${dayMonth(e.date)} ${e.time}</code>`,
          ...(e.room ? [`🚪 ${t.room}: <b>${esc(e.room)}</b>`] : []),
          ...(e.teacher ? [`👨‍🏫 <i>${esc(e.teacher)}</i>`] : []),
          "", t.examLuck,
        ];
        add(1, uid, chatId, "exam", lines.join("\n"), () => { sent[key] = clk.nowSec; });
      }
    }

    // Campus events the user signed up for: ~2 hours before.
    for (const ev of (user && user.attending_events) || []) {
      const left = Math.floor(tashkentToMs(ev.date, /^\d{2}:\d{2}$/.test(ev.time || "") ? ev.time : "09:00") / 1000) - clk.nowSec;
      if (!(left > 0 && left <= 2.5 * 3600) || ev.reminded) continue;
      const lines = [t.eventTitle(when(t, left)), "", `📌 <b>${esc(ev.title)}</b>`, `⏰ <code>${esc(ev.time || "")}</code> · 📍 ${esc(ev.location || "UWED")}`];
      add(2, uid, chatId, "event", lines.join("\n"), () => { ev.reminded = true; }, link(t.openPost, ev.tg_link));
    }

    // Daily summary at the chosen time, Monday–Saturday.
    if (prefs.digest && clk.day !== 0 && (sub || (moodle && moodle.token))) {
      const holder = sub || moodle;
      const late = clk.mins - hmToMins(prefs.digestAt);
      if (late >= 0 && late <= DIGEST_CATCH_UP_MINS && holder.last_morning_digest !== clk.date) {
        const d = buildDigest(db, uid, clk, { specials, snap });
        if (d.hasContent) add(3, uid, chatId, "digest", d.text, () => { holder.last_morning_digest = clk.date; });
      }
    }

    if (!moodle) continue;
    if (prefs.deadlines) {
      const sent = sentMap(moodle, "notified_deadlines");
      pruneKeys(sent, clk.nowSec);
      for (const dl of moodle.deadlines || []) {
        const left = dl && dl.time ? dl.time - clk.nowSec : 0;
        if (left <= 0 || left > 2 * DAY_SEC) continue;
        const key = `${dl.id || dl.name}_${dl.time}_${left <= 3 * 3600 ? "3h" : left <= DAY_SEC ? "24h" : "48h"}`;
        if (sent[key] || (night && left > 3 * 3600)) continue;
        const stamp = tashkentStamp(dl.time * 1000);
        const lines = [
          t.deadlineTitle(when(t, left)), "",
          `📝 <b>${esc(dl.name || t.task)}</b>`,
          ...(dl.course ? [`📚 ${t.course}: <i>${esc(dl.course)}</i>`] : []),
          `🕒 ${t.due}: <code>${stamp.slice(8, 10)}.${stamp.slice(5, 7)} ${stamp.slice(11, 16)}</code>`,
        ];
        add(4, uid, chatId, "deadline", lines.join("\n"), () => { sent[key] = clk.nowSec; }, link(t.openMoodle, dl.url));
      }
    }
    if (Array.isArray(moodle.grades) && moodle.grades.length) {
      const current = normalizeGrades(moodle.grades);
      const remember = () => { moodle.last_grades = current; };
      if (!Array.isArray(moodle.last_grades) || !moodle.last_grades.length) remember(); // first sight: baseline, not news
      else {
        const changes = diffGrades(moodle.last_grades, moodle.grades);
        if (changes.length && prefs.grades && night) continue;
        if (changes.length && prefs.grades) {
          const rows = changes.map((c) => `• <b>${esc(c.course)}</b> — ${esc(c.item)}: <code>${esc(c.next)}</code>${c.prev ? ` (${t.gradeWas(esc(c.prev))})` : ""}`);
          add(5, uid, chatId, "grade", [t.gradeTitle, "", ...limited(rows, 8, t)].join("\n"), remember, link(t.openMoodle, "https://moodle.uwed.uz/grade/report/overview/index.php"));
        } else if (changes.length) remember();
      }
    }
    if (moodle.token_invalid && !moodle.expiry_notified && !night) {
      add(6, uid, chatId, "moodle_expired", t.moodleExpired, () => { moodle.expiry_notified = true; });
    }
  }
  return plan.sort((a, b) => a.prio - b.prio);
}

/**
 * @param send  async ({chatId, text, reply_markup}) -> Telegram envelope
 * @param save  async () persists the database
 */
async function dispatchAlerts(db, plan, { send, save, isGone = () => false, deadline = Infinity, batchSize = 20 } = {}) {
  const stats = { planned: plan.length, sent: 0, failed: 0, gone: 0, by_kind: {} };
  for (let i = 0; i < plan.length && Date.now() < deadline; i += batchSize) {
    await Promise.all(
      plan.slice(i, i + batchSize).map(async (a) => {
        const res = await send(a);
        if (res && res.ok) {
          a.commit();
          stats.sent++;
          stats.by_kind[a.kind] = (stats.by_kind[a.kind] || 0) + 1;
        } else if (isGone(res)) {
          // The user blocked the bot: stop trying until they write again.
          const u = db.users[a.uid] || (db.users[a.uid] = { id: a.uid });
          u.bot_blocked = true;
          stats.gone++;
        } else stats.failed++; // not committed, so the next run retries
      })
    );
    // Without a record of what was sent, the next run would send it again: at
    // most one batch may be repeated, never the whole list.
    let saved = await save();
    if (saved && saved.ok === false) saved = await save();
    if (saved && saved.ok === false) {
      stats.save_failed = true;
      break;
    }
  }
  return stats;
}

module.exports = { planAlerts, dispatchAlerts, buildDigest, classesOn, examsOf, freeWindows, prefsOf, langOf, SLOTS };
