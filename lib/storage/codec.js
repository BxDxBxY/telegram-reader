"use strict";
// Optional encryption-at-rest (AES-256-GCM) for the document that holds user
// data. Enabled by DB_ENCRYPTION_KEY; plaintext documents stay readable, so it
// can be switched on at any time. DB_ENCRYPTION_KEY_PREVIOUS allows rotation.
const crypto = require("crypto");

const MARK = "uwed-enc-v1";
const derive = (secret) => crypto.scryptSync(secret, "uwed-helpdesk-db", 32);
const keyCache = new Map();

function keyFor(secret) {
  if (!keyCache.has(secret)) keyCache.set(secret, derive(secret));
  return keyCache.get(secret);
}

function encode(plain) {
  const secret = process.env.DB_ENCRYPTION_KEY;
  if (!secret) return plain;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", keyFor(secret), iv);
  const data = Buffer.concat([c.update(plain, "utf-8"), c.final()]);
  return JSON.stringify({
    enc: MARK,
    iv: iv.toString("base64"),
    tag: c.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  });
}

/** Throws when the document is encrypted and no configured key opens it. */
function decode(stored) {
  if (!stored || !stored.startsWith(`{"enc":"${MARK}"`)) return stored;
  const box = JSON.parse(stored);
  for (const secret of [process.env.DB_ENCRYPTION_KEY, process.env.DB_ENCRYPTION_KEY_PREVIOUS]) {
    if (!secret) continue;
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", keyFor(secret), Buffer.from(box.iv, "base64"));
      d.setAuthTag(Buffer.from(box.tag, "base64"));
      return Buffer.concat([d.update(Buffer.from(box.data, "base64")), d.final()]).toString("utf-8");
    } catch (_) {
      // Wrong key: try the next one, then fail loudly below.
    }
  }
  throw new Error("Database is encrypted and DB_ENCRYPTION_KEY does not open it");
}

module.exports = { encode, decode };
