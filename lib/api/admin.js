"use strict";
// Admin-only API: dashboard data, user control, tickets, channels, snapshot.
const { loadDb, updateDb } = require("../db");
const { saveSnapshot } = require("../snapshot");
const { recordTelemetry, adminControlUser, adminManageChannels, adminSetMaintenance } = require("../record");
const { messageUser, messageEveryone } = require("../outreach");
const { tick } = require("../jobs");
const tickets = require("../tickets");
const { replyToTicket, setTicketStatus } = require("../support");
const { DEFAULT_ADMIN_ID, ADMIN_USERNAME } = require("../config");

const ok = (res, data = {}) => res.status(200).json({ success: true, ...data });
const uidOf = (body) => String(body.target_uid || "").trim();

function moodleOverview(all) {
  return Object.fromEntries(
    Object.entries(all).filter(([, m]) => m).map(([uid, m]) => [uid, {
      connected: Boolean(m.token) && !m.token_invalid,
      username: m.username || "",
      fullname: m.fullname || "",
      courses_count: (m.courses || []).length,
      deadlines_count: (m.deadlines || []).length,
      notify_classes: m.notify_classes !== false,
      notify_deadlines: m.notify_deadlines !== false,
      notify_grades: m.notify_grades !== false,
      updated_at: m.updated_at || null,
    }])
  );
}

async function dashboard({ res }) {
  const db = await loadDb(true);
  const users = Object.values(db.users)
    .filter((u) => u && String(u.id) !== "12345")
    .sort((a, b) => String(b.last_seen || "").localeCompare(String(a.last_seen || "")));
  const moodleUsers = moodleOverview(db.moodle_users);
  return ok(res, {
    db_loaded: db._loaded !== false,
    summary: {
      maintenance_mode: db.maintenance_mode === true,
      total_users: users.length,
      blocked_users: users.filter((u) => u.blocked).length,
      pro_users: users.filter((u) => u.is_pro).length,
      total_events: db.events.length,
      total_feedbacks: db.feedbacks.length,
      active_room_reports: Object.keys(db.room_reports).length,
      total_subscriptions: Object.keys(db.subscriptions).length,
      moodle_connected: Object.values(moodleUsers).filter((m) => m.connected).length,
    },
    users,
    moodle_users: moodleUsers,
    campus_relay_url: db.campus_relay_url || null,
    campus_relay_updated_at: db.campus_relay_updated_at || null,
    campus_snapshot_meta: db.campus_snapshot_meta || null,
    jobs: db.jobs || {},
    counters: db.counters,
    feedbacks: db.feedbacks.map((t) => ({ ...t, no: tickets.shortId(t), status: tickets.statusOf(t) })),
    ticket_stats: tickets.analytics(db),
    room_reports: db.room_reports,
    subscriptions: db.subscriptions,
    tracked_channels: db.tracked_channels,
    channel_posts: db.channel_posts,
    campus_events: db.campus_events,
    events: db.events.slice(0, 120),
  });
}

async function setRelayUrl({ req, res, body }) {
  const relayUrl = String(body.relay_url || req.query.relay_url || "").trim().replace(/\/+$/, "");
  if (relayUrl && !/^https?:\/\/[^\s/]+/.test(relayUrl)) return res.status(400).json({ success: false, error: "bad_url" });
  const r = await updateDb((db) => {
    db.campus_relay_url = relayUrl;
    db.campus_relay_updated_at = Date.now();
  });
  return res.status(200).json({ success: r.ok, campus_relay_url: relayUrl });
}

async function getRelayUrl({ res }) {
  const db = await loadDb();
  return ok(res, { campus_relay_url: db.campus_relay_url || null, updated_at: db.campus_relay_updated_at || null });
}

async function checkSyncRequest({ res }) {
  const db = await loadDb();
  const p = db.pending_sync_request || null;
  return ok(res, { pending: Boolean(p), requested_at: p ? p.requested_at : null, last_snapshot_meta: db.campus_snapshot_meta || null });
}

/** Snapshot pushed by the campus PC (optional since the cloud harvests itself). */
async function syncSnapshot({ res, body }) {
  const source = String(body.source || "office_pc").slice(0, 60);
  const saved = await saveSnapshot(body.snapshot || body, source, { force: body.force === true });
  if (!saved.ok) {
    const retryable = ["storage_unavailable", "write_failed", "conflict"].includes(saved.reason);
    return res.status(retryable ? 503 : 422).json({ success: false, persisted: false, error: saved.reason });
  }
  const { meta, snapshot } = saved;
  await recordTelemetry({
    user: { id: DEFAULT_ADMIN_ID, username: ADMIN_USERNAME },
    action: "campus_snapshot_sync",
    detail: `${meta.rooms_count} rooms, ${meta.teachers_count} teachers, ${meta.events_count} classes from ${source}`,
    source: "campus_agent",
  });
  return ok(res, {
    persisted: true,
    updated_at: snapshot.updated_at,
    source: snapshot.source,
    counts: { slots: meta.slots_count, rooms: meta.rooms_count, teachers: meta.teachers_count, events: Object.keys(snapshot.events).length },
  });
}

async function requestSync({ res }) {
  await updateDb((db) => { db.pending_sync_request = { requested_at: Date.now(), requested_by: "admin" }; });
  const out = await tick({ only: "snapshot", force: true, budgetMs: 45000 });
  return ok(res, { message: "Snapshot refresh started", result: out.snapshot || null });
}

const channelReply = (res, db) => ok(res, { tracked_channels: db.tracked_channels, channel_posts: db.channel_posts });

async function sendToUsers({ res, body }) {
  const target = uidOf(body);
  const text = String(body.text || "").trim();
  if (!text) return res.status(400).json({ success: false, error: "Empty text" });
  if (target !== "ALL") {
    const r = await messageUser(target, text);
    return res.status(200).json({ success: r.ok, tg_response: { ok: r.ok, description: r.description } });
  }
  const r = await messageEveryone(text);
  return res.status(200).json({ success: true, delivered: r.delivered, total: r.total, skipped_blocked: r.skipped, not_attempted: r.not_attempted.length });
}

const GET = {
  get_relay_url: getRelayUrl,
  check_sync_request: checkSyncRequest,
  set_relay_url: setRelayUrl,
  dashboard,
};

const POST = {
  set_relay_url: setRelayUrl,
  sync_snapshot: syncSnapshot,
  relay_sync: syncSnapshot,
  request_sync: requestSync,
  admin_send_message: sendToUsers,
  admin_toggle_maintenance: async ({ res, body }) => ok(res, { maintenance_mode: (await adminSetMaintenance({ enabled: Boolean(body.enabled) })).maintenance_mode }),
  admin_add_channel: async ({ res, body }) => channelReply(res, await adminManageChannels({ action: "add", channel: body.channel })),
  admin_remove_channel: async ({ res, body }) => channelReply(res, await adminManageChannels({ action: "remove", channel: body.channel })),
  admin_sync_channels: async ({ res }) => channelReply(res, await adminManageChannels({ action: "sync" })),
  admin_toggle_block: async ({ res, body }) => {
    const db = await adminControlUser({ target_uid: uidOf(body), set_blocked: Boolean(body.blocked) });
    const user = db.users[uidOf(body)] || null;
    return ok(res, { blocked: Boolean(user && user.blocked), user });
  },
  admin_toggle_pro: async ({ res, body }) => {
    const db = await adminControlUser({ target_uid: uidOf(body), set_pro: Boolean(body.is_pro) });
    return ok(res, { is_pro: Boolean(body.is_pro), user: db.users[uidOf(body)] || null });
  },
  admin_set_note: async ({ res, body }) => {
    const db = await adminControlUser({ target_uid: uidOf(body), admin_note: String(body.note || "") });
    return ok(res, { user: db.users[uidOf(body)] || null });
  },
  admin_ticket_reply: async ({ res, body }) => {
    const text = String(body.text || "").trim();
    if (!text) return res.status(400).json({ success: false, error: "Empty text" });
    const r = await replyToTicket(String(body.ticket_id || ""), text);
    return res.status(r.error ? 404 : 200).json({ success: r.ok, delivered: r.delivered, ticket: r.ticket || null });
  },
  admin_ticket_status: async ({ res, body }) => {
    const r = await setTicketStatus(String(body.ticket_id || ""), String(body.status || ""));
    return res.status(r.ticket ? 200 : 404).json({ success: r.ok, ticket: r.ticket || null });
  },
};

module.exports = { GET, POST };
