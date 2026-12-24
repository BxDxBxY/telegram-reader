"use strict";
// GET ?action=public_state - everything the Mini App needs at start-up.
const { loadDb } = require("../db");
const { loadSnapshot, snapshotMeta } = require("../snapshot");
const { identify, isAdminRequest } = require("../auth");
const { publicReports } = require("../crowd");
const { tick, trafficTickDue } = require("../jobs");
const { runInBackground } = require("../background");
const { tashkentDate, addDaysIso } = require("../time");

/** Hide manual events that ended more than a day ago; channel posts stay as a feed. */
function visibleEvents(db, isAdmin, today = tashkentDate()) {
  const manual = db.campus_events.filter((e) => (e.approved !== false || isAdmin) && !(e.date && e.date < addDaysIso(today, -1)));
  return [...db.channel_posts, ...manual];
}

function moodleSummary(m) {
  if (!m) return { connected: false };
  return {
    connected: Boolean(m.token) && !m.token_invalid,
    expired: Boolean(m.token_invalid),
    username: m.username || "",
    fullname: m.fullname || "",
    notify_classes: m.notify_classes !== false,
    notify_deadlines: m.notify_deadlines !== false,
    notify_grades: m.notify_grades !== false,
    morning_digest: m.morning_digest !== false,
    morning_digest_time: m.morning_digest_time || "07:45",
    lead_time_mins: Number(m.lead_time_mins) || 20,
    updated_at: m.updated_at || null,
  };
}

async function publicState(req, res) {
  const db = await loadDb();
  const { verified, user } = identify(req);
  // An unsigned guest may still refer to their own anonymous web ID.
  const guest = String((req.query && req.query.uid) || "");
  const uid = verified ? String(user.id) : /^web_[a-z0-9]{4,16}$/.test(guest) ? guest : "";
  const isAdmin = isAdminRequest(req);
  const record = (uid && db.users[uid]) || null;

  if (!isAdmin && record && record.blocked) {
    return res.status(200).json({
      success: true, is_blocked: true, is_admin: false, room_reports: {}, campus_events: [], attending_events: [],
    });
  }

  // User traffic doubles as a scheduler: see lib/jobs.js.
  if (trafficTickDue()) runInBackground("traffic_tick", () => tick({ budgetMs: 40000 }));

  const snap = await loadSnapshot();
  return res.status(200).json({
    success: true,
    verified,
    maintenance_mode: db.maintenance_mode === true,
    is_blocked: false,
    is_admin: isAdmin,
    is_pro: Boolean(record && record.is_pro),
    preferred_lang: (record && record.preferred_lang) || null,
    tracked_channels: db.tracked_channels,
    refresh_interval_mins: 10,
    last_channel_sync_ms: db.last_channel_sync_ms || Date.now(),
    room_reports: publicReports(db.room_reports, Date.now(), uid),
    campus_events: visibleEvents(db, isAdmin),
    attending_events: (verified && record && record.attending_events) || [],
    my_subscription: (verified && db.subscriptions[uid]) || null,
    my_moodle: moodleSummary(verified ? db.moodle_users[uid] : null),
    campus_snapshot_meta: snapshotMeta(snap),
  });
}

module.exports = { publicState, visibleEvents, moodleSummary };
