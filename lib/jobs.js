"use strict";
// Background jobs and the "tick" that runs whichever are due.
//
// tick() may be called by anything: Vercel Cron, GitHub Actions, an external
// pinger, the campus PC or ordinary user traffic. A lease in the database makes
// sure that only one caller works at a time.
const { loadDb, saveDb, updateDb } = require("./db");
const { loadSnapshot, saveSnapshot } = require("./snapshot");
const { harvest } = require("./harvest");
const { getSchedule, getSpecials, scheduleMonday } = require("./schedule");
const { planAlerts, dispatchAlerts, prefsOf } = require("./alerts");
const { syncTrackedChannels } = require("./channels");
const { pruneDb } = require("./record");
const moodle = require("./moodle");
const telegram = require("./telegram");
const { mapLimit, sleep } = require("./http");
const { getStorage } = require("./storage");
const { clock, hmToMins } = require("./time");
const { isPreviewDeployment } = require("./config");
const log = require("./log");

const MIN = 60 * 1000;
const EVERY = { alerts: 4 * MIN, snapshot: 3 * 60 * MIN, channels: 15 * MIN };
const LEASE_MS = 90 * 1000;
const MOODLE_POLL_MS = 20 * MIN;
const SCHEDULE_TTL_MS = 3 * 60 * MIN;

let lastTickMs = 0;

async function acquire(name, nowMs, force) {
  const id = `${nowMs}-${Math.random().toString(36).slice(2)}`;
  const { ok, result } = await updateDb((db) => {
    db.jobs = db.jobs || {};
    const j = db.jobs[name] || (db.jobs[name] = {});
    if (j.lease_until > nowMs || (!force && nowMs - (j.last_run || 0) < EVERY[name])) return false;
    j.lease_until = nowMs + LEASE_MS;
    j.lease_id = id;
    return true;
  });
  if (!result || !ok) return null;
  // Another instance may have written its own lease in the same moment, in which
  // case the last writer wins. Give such a write time to land before checking.
  await sleep(getStorage().atomic ? 100 : 1500);
  const db = await loadDb(true);
  return db.jobs && db.jobs[name] && db.jobs[name].lease_id === id ? id : null;
}

async function release(name, id, summary, { retrySoon = false } = {}) {
  await updateDb((db) => {
    const j = (db.jobs && db.jobs[name]) || {};
    if (j.lease_id !== id) return;
    j.lease_until = 0;
    j.last_run = retrySoon ? Date.now() - EVERY[name] + 10 * MIN : Date.now();
    j.last_result = summary;
    if (!summary.error) j.last_success = Date.now();
  });
}

const running = new Set(); // jobs active in this instance

async function runJob(name, fn, opts) {
  if (running.has(name)) return { skipped: true };
  running.add(name);
  try {
    return await runLeased(name, fn, opts);
  } finally {
    running.delete(name);
  }
}

async function runLeased(name, fn, { nowMs, force }) {
  // Cheap check on the cached document: most calls end here.
  const j = ((await loadDb()).jobs || {})[name] || {};
  if (j.lease_until > nowMs || (!force && nowMs - (j.last_run || 0) < EVERY[name])) return { skipped: true };
  const id = await acquire(name, nowMs, force);
  if (!id) return { skipped: true };
  const started = Date.now();
  let summary;
  let retrySoon = false;
  try {
    summary = await fn();
    retrySoon = Boolean(summary.error);
  } catch (e) {
    log.error("job.failed", { name, error: e });
    summary = { error: String(e.message || e).slice(0, 200) };
    retrySoon = true;
  }
  summary.ms = Date.now() - started;
  await release(name, id, summary, { retrySoon });
  log.info("job.done", { name, ...summary });
  return summary;
}

async function snapshotJob({ budgetMs }) {
  const prev = await loadSnapshot(true);
  const h = await harvest({ prev, budgetMs });
  if (!h.ok) return { error: h.reason, detail: h.error || "" };
  const s = await saveSnapshot(h.snapshot, "cloud_cron");
  return s.ok ? { week: s.meta.week_monday, events: s.meta.events_count, rooms: s.meta.rooms_count } : { error: s.reason };
}

async function channelsJob() {
  const db = await loadDb(true);
  const posts = await syncTrackedChannels(db);
  pruneDb(db);
  await saveDb(db, true);
  return { posts };
}

/** Does this user need today's classes within the next hour (or for the digest)? */
function needsSchedule(db, uid, clk) {
  const p = prefsOf(db, uid);
  if (p.digest) {
    const late = clk.mins - hmToMins(p.digestAt);
    if (late >= -30 && late <= 180) return true;
  }
  return p.classes && clk.mins >= hmToMins("07:30") && clk.mins <= hmToMins("18:45");
}

/** Replace cached timetables that are old or belong to another week. */
async function refreshSchedules(db, clk, deadline) {
  const week = scheduleMonday(clk.nowMs);
  const byTarget = new Map();
  for (const [uid, sub] of Object.entries(db.subscriptions)) {
    if (!sub || !sub.target_id || sub.notify === false || String(sub.target_id) === uid) continue;
    if (sub.cached_week === week && clk.nowMs - (sub.cached_ms || 0) < SCHEDULE_TTL_MS) continue;
    if (!needsSchedule(db, uid, clk)) continue;
    const type = ["TEACHER", "ROOM"].includes(sub.kind) ? sub.kind : "STUDENT";
    const key = `${type}|${sub.target_id}`;
    if (!byTarget.has(key)) byTarget.set(key, { type, id: String(sub.target_id), subs: [] });
    byTarget.get(key).subs.push(sub);
  }
  let refreshed = 0;
  await mapLimit([...byTarget.values()], 8, async ({ type, id, subs }) => {
    try {
      const res = await getSchedule({ type, id, week });
      if (res.fallback && (res.stale_week || !res.data.length)) return; // unknown, keep the cache
      const events = res.data.slice(0, 80).map(compactForCache).filter((e) => e.d >= 1 && e.d <= 7 && e.s >= 1 && e.s <= 8);
      const groups = [...new Set(res.data.map((e) => e.groups).filter(Boolean))].slice(0, 10);
      for (const sub of subs) Object.assign(sub, { cached_events: events, cached_groups: groups, cached_week: week, cached_ms: clk.nowMs });
      refreshed++;
    } catch (e) {
      log.warn("jobs.schedule_failed", { type, error: e });
    }
  }, () => Date.now() > deadline);
  return { targets: byTarget.size, refreshed };
}

const compactForCache = (e) => ({
  d: Number(e.week_day ?? e.d ?? 0),
  s: Number(e.slot_id ?? e.s ?? 0),
  t: String(e.title || e.t || e.lesson_name || "").slice(0, 90),
  r: String(e.room_number || e.r || "").slice(0, 24),
  i: String(e.instructor || e.i || "").slice(0, 60),
  ...(e.study_type || e.st ? { st: String(e.study_type || e.st).slice(0, 20) } : {}),
});

/** Copy a Moodle poll result into the user's record. */
function applyMoodle(rec, acc, nowMs) {
  rec.last_moodle_poll_ts = nowMs;
  if (!acc.ok) {
    if (acc.error === "invalid_token") rec.token_invalid = true;
    return false;
  }
  rec.token_invalid = false;
  rec.expiry_notified = false;
  rec.userid = acc.info.userid;
  if (acc.info.fullname) rec.fullname = acc.info.fullname;
  if (acc.courses) rec.courses = acc.courses;
  if (acc.deadlines) rec.deadlines = acc.deadlines;
  if (acc.grades.length) rec.grades = acc.grades;
  return true;
}

async function refreshMoodle(db, nowMs, deadline, force) {
  const due = Object.entries(db.moodle_users)
    .filter(([, m]) => m && m.token && !m.token_invalid && (force || nowMs - (m.last_moodle_poll_ts || 0) >= MOODLE_POLL_MS))
    .sort((a, b) => (a[1].last_moodle_poll_ts || 0) - (b[1].last_moodle_poll_ts || 0)); // longest waiting first
  let refreshed = 0;
  await mapLimit(due, 5, async ([, rec]) => {
    if (applyMoodle(rec, await moodle.fetchAccount(rec.token, { sinceDays: 2, nowMs }), nowMs)) refreshed++;
  }, () => Date.now() > deadline);
  return { due: due.length, refreshed };
}

async function alertsJob({ budgetMs, force }) {
  const started = Date.now();
  const db = await loadDb(true);
  if (!db._loaded) return { error: "db_unavailable" };
  const clk = clock();
  const snap = await loadSnapshot();
  const week = scheduleMonday(clk.nowMs);

  const schedules = await refreshSchedules(db, clk, started + budgetMs * 0.35);
  const specials = { week, items: await getSpecials(week).catch(() => []) };

  const opts = {
    send: (a) => telegram.sendMessage(a.chatId, a.text, { reply_markup: a.reply_markup }),
    save: () => saveDb(db, true),
    isGone: telegram.isGone,
    deadline: started + budgetMs,
  };
  // Class and exam reminders cannot wait for slow Moodle polls: send them first.
  const first = await dispatchAlerts(db, planAlerts(db, clk, { specials, snap }), opts);
  const moodleStats = await refreshMoodle(db, clk.nowMs, started + budgetMs * 0.8, force);
  if (first.save_failed) return { error: "db_write_failed", sent: first.sent };
  const second = await dispatchAlerts(db, planAlerts(db, clk, { specials, snap }), opts);
  await saveDb(db, true);

  return {
    sent: first.sent + second.sent,
    failed: first.failed + second.failed,
    gone: first.gone + second.gone,
    subs: Object.keys(db.subscriptions).length,
    schedules: schedules.refreshed,
    moodle_total: Object.keys(db.moodle_users).length,
    moodle_refreshed: moodleStats.refreshed,
  };
}

/** Is the stored timetable outdated? */
async function snapshotIsDue(db, nowMs) {
  if (db.pending_sync_request) return true;
  const snap = await loadSnapshot();
  return snap.week_monday !== scheduleMonday(nowMs) || nowMs - (snap.updated_at || 0) > EVERY.snapshot;
}

/**
 * Run due jobs.
 * @param only   restrict to one job name
 * @param force  ignore the schedule (never the lease)
 */
async function tick({ only = null, force = false, budgetMs = 45000 } = {}) {
  if (isPreviewDeployment()) return { skipped: "preview" };
  const started = Date.now();
  const left = () => Math.max(3000, budgetMs - (Date.now() - started));
  const want = (name) => !only || only === name;
  const out = {};
  if (want("alerts")) out.alerts = await runJob("alerts", () => alertsJob({ budgetMs: Math.min(left(), 30000), force }), { nowMs: Date.now(), force });
  const db = await loadDb();
  if (want("snapshot") && (force || (await snapshotIsDue(db, Date.now()))) && left() > 12000) {
    out.snapshot = await runJob("snapshot", () => snapshotJob({ budgetMs: left() - 4000 }), { nowMs: Date.now(), force: force || Boolean(db.pending_sync_request) });
  }
  if (want("channels") && left() > 8000) out.channels = await runJob("channels", channelsJob, { nowMs: Date.now(), force });
  return out;
}

/** Cheap check used on ordinary requests: at most one tick a minute per instance. */
function trafficTickDue(nowMs = Date.now()) {
  if (isPreviewDeployment() || nowMs - lastTickMs < MIN) return false;
  lastTickMs = nowMs;
  return true;
}

module.exports = { tick, trafficTickDue, refreshSchedules, compactForCache, applyMoodle, EVERY };
