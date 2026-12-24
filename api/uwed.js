"use strict";
// /api/uwed - timetable, search, Moodle/HEMIS proxy and the lost & found board.
// This file only routes; the work is done in lib/.
const timetable = require("../lib/api/timetable");
const accounts = require("../lib/api/accounts");
const { setCors, noStore } = require("../lib/api/respond");
const { bodyOf } = require("../lib/auth");
const { scheduleMonday } = require("../lib/schedule");
const { mondayOf } = require("../lib/time");
const log = require("../lib/log");

const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
const SCRAPER = /python|urllib|curl|wget|scrapy|httpx|aiohttp|postman|insomnia/i;

module.exports = async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(200).end();
  const query = (req.query = req.query || {});

  // A courtesy barrier against casual scraping, not a security control.
  if (SCRAPER.test(String(req.headers["user-agent"] || "")) && req.headers["x-uwed-client"] !== "uwed-helpdesk-v3") {
    noStore(res);
    return res.status(403).json({ success: false, error: "Protected UWED Helpdesk API. Automated scraping is prohibited." });
  }

  const action = String(query.action || "slots");
  const lang = ["uz", "ru", "en"].includes(String(query.lang || "").toLowerCase()) ? String(query.lang).toLowerCase() : "uz";
  try {
    const personal = own(accounts, action);
    if (personal) {
      noStore(res);
      return await personal({ req, res, body: bodyOf(req), lang });
    }
    const handler = own(timetable, action);
    if (!handler) {
      noStore(res);
      return res.status(400).json({ success: false, error: "Unknown action" });
    }
    const date = String(query.date || query.start_time || "");
    const week = /^\d{4}-\d{2}-\d{2}$/.test(date) ? mondayOf(date) : scheduleMonday();
    // Public and identical for everyone: let Vercel's edge absorb the load.
    // Handlers switch this off for fallback answers.
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");
    return await handler({ req, res, q: String(query.q || "").trim().slice(0, 100), lang, week });
  } catch (e) {
    log.error("uwed.failed", { action, error: e });
    noStore(res);
    // The Mini App treats an empty list as "nothing found", so flag the failure.
    return res.status(503).json({ success: false, ok: false, data: [], error: "temporarily_unavailable" });
  }
};
