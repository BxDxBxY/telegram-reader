"use strict";
// Who is calling? The only trusted identity is Telegram's signed initData.
// `user` objects in request bodies are client-supplied and only ever used for
// display fields or anonymous web guests.
const crypto = require("crypto");
const { botToken, isAdminId, DEFAULT_ADMIN_ID, ADMIN_USERNAME } = require("./config");

const DAY = 86400;
const USER_MAX_AGE_SEC = 7 * DAY; // the Mini App can stay open in Telegram for days
const ADMIN_MAX_AGE_SEC = DAY;

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/** Validate initData (HMAC + age). Returns the Telegram user or null. */
function verifyInitData(raw, maxAgeSec = USER_MAX_AGE_SEC, nowMs = Date.now()) {
  const token = botToken();
  if (!raw || !token) return null; // without a token anyone could compute the HMAC
  try {
    const params = new URLSearchParams(String(raw));
    const hash = params.get("hash");
    if (!hash) return null;
    params.delete("hash");
    const check = Array.from(params.keys()).sort().map((k) => `${k}=${params.get(k)}`).join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
    const expected = crypto.createHmac("sha256", secret).update(check).digest("hex");
    if (!safeEqual(expected, hash)) return null;
    const age = Math.floor(nowMs / 1000) - Number(params.get("auth_date"));
    if (!(age <= maxAgeSec && age >= -300)) return null;
    const user = JSON.parse(params.get("user") || "null");
    return user && /^\d+$/.test(String(user.id)) ? user : null;
  } catch (_) {
    return null; // malformed input is simply not a valid signature
  }
}

const bodyOf = (req) => {
  if (typeof req.body !== "string") return req.body || {};
  try {
    return JSON.parse(req.body || "{}") || {};
  } catch (_) {
    return {};
  }
};

const initDataOf = (req) => (req.headers && req.headers["x-tg-init-data"]) || bodyOf(req).initData || "";

/**
 * Mini Apps opened from a reply-keyboard button receive no initData at all, so
 * the bot puts a signed, expiring token into that button's URL instead. It
 * proves the user ID only and is never accepted for admin access.
 */
const LAUNCH_TTL_SEC = 30 * DAY;
const launchSig = (body) => crypto.createHmac("sha256", botToken()).update(`launch:${body}`).digest("base64url").slice(0, 32);

function launchToken(uid, nowMs = Date.now()) {
  if (!botToken() || !/^\d+$/.test(String(uid))) return "";
  // Rounded to a day so that the keyboard's URL does not change on every message.
  const body = `${uid}.${(Math.floor(nowMs / 1000 / DAY) + 1) * DAY + LAUNCH_TTL_SEC}`;
  return `${body}.${launchSig(body)}`;
}

function verifyLaunchToken(token, nowMs = Date.now()) {
  const m = /^((\d{1,20})\.(\d{10}))\.([\w-]{32})$/.exec(String(token || ""));
  if (!m || !botToken() || Number(m[3]) * 1000 < nowMs || !safeEqual(launchSig(m[1]), m[4])) return null;
  return { id: Number(m[2]) };
}

/** The verified Telegram user behind this request, or null. */
const telegramUser = (req) =>
  verifyInitData(initDataOf(req)) || verifyLaunchToken((req.headers && req.headers["x-launch-token"]) || bodyOf(req).launch_token);

/**
 * Identity used for analytics: verified Telegram user, or an anonymous web
 * guest. An unverified numeric ID is never accepted as an identity.
 */
function identify(req) {
  const claimed = bodyOf(req).user || {};
  const tg = telegramUser(req);
  if (tg) {
    return {
      verified: true,
      user: {
        id: tg.id,
        first_name: tg.first_name || "",
        last_name: tg.last_name || "",
        username: tg.username || "",
        language_code: tg.language_code || "",
        phone: typeof claimed.phone === "string" ? claimed.phone.slice(0, 32) : "",
        preferred_lang: claimed.preferred_lang,
      },
    };
  }
  const guest = /^web_[a-z0-9]{4,16}$/.test(String(claimed.id || "")) ? String(claimed.id) : "web_anon";
  return { verified: false, user: { id: guest, first_name: "WebUser", language_code: String(claimed.language_code || "").slice(0, 5) } };
}

/** Key shared with the campus PC scripts, which derive it the same way. */
function adminKey() {
  const token = botToken();
  if (!token) return null;
  return crypto.createHmac("sha256", token).update(`uwed_admin_${DEFAULT_ADMIN_ID}_${ADMIN_USERNAME}`).digest("hex").slice(0, 32);
}

function isAdminRequest(req) {
  const given = (req.query && req.query.key) || (req.headers && req.headers["x-admin-key"]) || bodyOf(req).admin_key || "";
  const expected = adminKey();
  if (given && expected && safeEqual(given, expected)) return true;
  const u = verifyInitData(initDataOf(req), ADMIN_MAX_AGE_SEC);
  return Boolean(u && isAdminId(u.id));
}

/** Schedulers: CRON_SECRET as a bearer token (Vercel Cron's convention). */
function isCronRequest(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const bearer = String((req.headers && req.headers.authorization) || "").replace(/^Bearer\s+/i, "");
  return safeEqual(bearer, secret) || safeEqual((req.query && req.query.secret) || "", secret);
}

// https://core.telegram.org/bots/webhooks — updates come from these ranges only.
const TELEGRAM_NETS = [["149.154.160.0", 20], ["91.108.4.0", 22]];
const ipToInt = (ip) => ip.split(".").reduce((n, p) => (n << 8) + Number(p), 0) >>> 0;

function isTelegramIp(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip || ""))) return false;
  const n = ipToInt(ip);
  return TELEGRAM_NETS.some(([net, bits]) => (n >>> (32 - bits)) === (ipToInt(net) >>> (32 - bits)));
}

/**
 * Did this webhook call really come from Telegram?
 *  "verified"  - secret token matches, or no secret is configured and the IP is Telegram's
 *  "untrusted" - no secret configured and the origin cannot be confirmed
 *  "forged"    - secret configured and wrong/missing
 */
function webhookTrust(req) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (secret) return safeEqual(req.headers["x-telegram-bot-api-secret-token"], secret) ? "verified" : "forged";
  if (!process.env.VERCEL) return "verified"; // local development
  return isTelegramIp(String(req.headers["x-real-ip"] || "").trim()) ? "verified" : "untrusted";
}

module.exports = {
  verifyInitData, launchToken, verifyLaunchToken, telegramUser, identify, adminKey, isAdminRequest, isCronRequest, webhookTrust, isTelegramIp, bodyOf, safeEqual,
};
