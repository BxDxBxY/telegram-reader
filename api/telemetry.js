"use strict";
// /api/telemetry - user actions, public state, schedulers and the admin API.
// This file only authenticates and routes; the work is done in lib/.
const { identify, isAdminRequest, isCronRequest, adminKey, bodyOf } = require("../lib/auth");
const { loadDb } = require("../lib/db");
const { tick } = require("../lib/jobs");
const { setCors, noStore } = require("../lib/api/respond");
const { publicState } = require("../lib/api/public-state");
const userActions = require("../lib/api/user-actions");
const admin = require("../lib/api/admin");
const { DEFAULT_ADMIN_ID, ADMIN_USERNAME, isAdminId } = require("../lib/config");
const log = require("../lib/log");

const JOBS = { cron_alerts: null, cron_refresh: "snapshot", cron_channels: "channels" };

/**
 * Scheduler endpoint. Anyone may "ring the bell": jobs keep their own schedule
 * and a lease, so extra calls do nothing. Forcing a run needs the admin key or
 * CRON_SECRET; with CRON_SECRET + CRON_REQUIRE_SECRET=1 anonymous calls are refused.
 */
async function cron(req, res, action, body) {
  const trusted = isCronRequest(req) || isAdminRequest(req);
  if (!trusted && process.env.CRON_REQUIRE_SECRET === "1") return res.status(401).json({ success: false, error: "Unauthorized" });
  const force = trusted && (req.query.force === "1" || Boolean(body.force));
  const out = await tick({ only: JOBS[action], force, budgetMs: 50000 });
  const a = out.alerts || {};
  return res.status(200).json({
    success: true,
    alerts_dispatched: a.sent || 0,
    checked_subs: a.subs || 0,
    checked_moodle: a.moodle_total || 0,
    refreshed_moodle: a.moodle_refreshed || 0,
    ...(trusted ? { jobs: out } : { skipped: Boolean(a.skipped) }),
  });
}

async function handle(req, res) {
  const body = bodyOf(req);
  req.query = req.query || {};
  const action = String(req.query.action || body.action || "");
  const isGet = req.method === "GET";

  if (Object.prototype.hasOwnProperty.call(JOBS, action)) return cron(req, res, action, body);
  if (isGet && action === "public_state") return publicState(req, res);

  const adminRoutes = isGet ? admin.GET : req.method === "POST" ? admin.POST : {};
  const adminRoute = isGet && !action ? admin.GET.dashboard : Object.prototype.hasOwnProperty.call(adminRoutes, action) ? adminRoutes[action] : null;
  if (adminRoute) {
    // Do not advertise the admin API to strangers.
    if (!isAdminRequest(req)) return res.status(404).json({ success: false, error: "Not found" });
    return adminRoute({ req, res, body });
  }

  const { verified, user } = identify(req);
  const uid = String(user.id);
  if (!isAdminId(verified ? uid : "")) {
    const db = await loadDb();
    if (db.users[uid] && db.users[uid].blocked) return res.status(403).json({ success: false, is_blocked: true, error: "Access Restricted" });
  }
  const ctx = { req, res, body, verified, user, uid };
  if (["my_tickets", "test_my_alerts"].includes(action)) return userActions[action](ctx);
  if (req.method !== "POST") return res.status(404).json({ success: false, error: "Not found" });
  const route = action !== "track" && Object.prototype.hasOwnProperty.call(userActions, action) ? userActions[action] : userActions.track;
  return route(ctx);
}

module.exports = async (req, res) => {
  setCors(res);
  noStore(res);
  if (req.method === "OPTIONS") return res.status(200).end();
  try {
    return await handle(req, res);
  } catch (e) {
    log.error("telemetry.failed", { action: req.query && req.query.action, error: e });
    return res.status(500).json({ success: false, error: "internal" });
  }
};
module.exports.getAdminSecretKey = adminKey;
module.exports.ADMIN_ID = DEFAULT_ADMIN_ID;
module.exports.ADMIN_USERNAME = ADMIN_USERNAME;
