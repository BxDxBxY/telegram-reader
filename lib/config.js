"use strict";
// Single place for environment-driven configuration. Values are read lazily so
// tests (and long-lived instances) see the current environment.

const DEFAULT_ADMIN_ID = "6906730753";
const ADMIN_USERNAME = "bxdxbxy"; // display / admin-key derivation only, never used to grant access

function botToken() {
  return process.env.UWED_HELPDESK_TOKEN || "";
}

function adminIds() {
  const raw = String(process.env.ADMIN_TELEGRAM_IDS || DEFAULT_ADMIN_ID);
  return raw.split(/[\s,;]+/).filter((x) => /^\d+$/.test(x));
}

// Usernames can be released and claimed by someone else, so admin access is
// decided by the immutable numeric Telegram ID only.
function isAdminId(id) {
  return id !== undefined && id !== null && adminIds().includes(String(id));
}

function selfBaseUrl() {
  const h =
    process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || "uwed-miniapp.vercel.app";
  return String(h).startsWith("http") ? String(h) : `https://${h}`;
}

// Preview deployments share env vars with production: they must never run
// background jobs that message real users.
function isPreviewDeployment() {
  return process.env.VERCEL_ENV === "preview";
}

module.exports = {
  DEFAULT_ADMIN_ID,
  ADMIN_USERNAME,
  UWED_HOST: "manage.uwed.uz",
  MOODLE_HOST: "moodle.uwed.uz",
  HEMIS_HOST: "student.uwed.uz",
  botToken,
  adminIds,
  isAdminId,
  selfBaseUrl,
  isPreviewDeployment,
};
