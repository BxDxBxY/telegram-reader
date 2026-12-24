"use strict";
// Structured one-line JSON logs (searchable in the Vercel log viewer).
// Secrets and personal data must not be passed in `fields`.

const SECRET_KEY = /token|password|secret|authorization|phone|init_?data/i;

function clean(value, depth = 0) {
  if (value instanceof Error) return value.message;
  if (value === null || typeof value !== "object") {
    return typeof value === "string" ? redact(value).slice(0, 500) : value;
  }
  if (depth > 2) return "[…]";
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => clean(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEY.test(k) ? "[redacted]" : clean(v, depth + 1);
  }
  return out;
}

// Bot tokens and Moodle tokens can appear inside URLs of error messages.
function redact(s) {
  return String(s)
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, "[bot-token]")
    .replace(/((?:ws)?token=)[^&\s"']+/gi, "$1[redacted]");
}

function emit(level, event, fields) {
  if (process.env.LOG_LEVEL === "silent") return;
  const line = JSON.stringify({ level, event, ...clean(fields || {}) });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

module.exports = {
  info: (event, fields) => emit("info", event, fields),
  warn: (event, fields) => emit("warn", event, fields),
  error: (event, fields) => emit("error", event, fields),
  redact,
};
