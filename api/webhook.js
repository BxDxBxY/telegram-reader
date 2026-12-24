"use strict";
// /api/webhook - Telegram bot. Screens and commands live in lib/bot/.
const { handleUpdate } = require("../lib/bot/handler");
const { webhookTrust, bodyOf } = require("../lib/auth");
const { tick, trafficTickDue } = require("../lib/jobs");
const { runInBackground } = require("../lib/background");
const { selfBaseUrl } = require("../lib/config");
const log = require("../lib/log");

/** Mini App address: the production domain unless this is another deployment. */
function appBase(req) {
  const host = process.env.VERCEL_ENV === "production" ? "" : req.headers["x-forwarded-host"] || req.headers.host;
  return `${host && /^[\w.:-]+$/.test(host) ? `https://${host}` : selfBaseUrl()}/`;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(200).json({ ok: true, status: "UWED Helpdesk Webhook is active 24/7" });
  const trust = webhookTrust(req);
  if (trust === "forged") return res.status(403).json({ ok: false });
  try {
    if (trust === "untrusted") log.warn("webhook.untrusted_origin");
    await handleUpdate(bodyOf(req), { base: appBase(req), trusted: trust === "verified" });
    if (trafficTickDue()) runInBackground("traffic_tick", () => tick({ budgetMs: 40000 }));
  } catch (e) {
    log.error("webhook.failed", { error: e });
  }
  // Always 200: Telegram would otherwise re-send the same update for hours.
  return res.status(200).json({ ok: true });
};
