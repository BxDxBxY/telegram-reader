#!/usr/bin/env node
"use strict";
// Registers the bot's webhook, command list and menu button.
//
//   UWED_HELPDESK_TOKEN=… TELEGRAM_WEBHOOK_SECRET=… node scripts/set-webhook.js [https://app-url]
//   node scripts/set-webhook.js --check      show the current webhook only
//
// Use the same TELEGRAM_WEBHOOK_SECRET value in Vercel and redeploy first:
// otherwise the new deployment would refuse Telegram's calls.
const { call } = require("../lib/telegram");
const { app } = require("../lib/bot/ui");
const { SETUP_COMMANDS } = require("../lib/bot/commands");

const args = process.argv.slice(2);
const check = args.includes("--check");
const base = `${(args.find((a) => /^https:\/\//.test(a)) || "https://uwed-miniapp.vercel.app").replace(/\/+$/, "")}/`;

async function must(method, payload) {
  const r = await call(method, payload);
  if (!r.ok) throw new Error(`${method}: ${r.description}`);
  return r.result;
}

async function show() {
  const i = await must("getWebhookInfo");
  console.log(`Webhook: ${i.url || "(not set)"}`);
  console.log(`Pending updates: ${i.pending_update_count}`);
  if (i.last_error_message) console.log(`Last error: ${i.last_error_message} (${new Date(i.last_error_date * 1000).toISOString()})`);
}

async function main() {
  if (!process.env.UWED_HELPDESK_TOKEN) throw new Error("Set UWED_HELPDESK_TOKEN");
  if (check) return show();
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET || "";
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret)) throw new Error("Set TELEGRAM_WEBHOOK_SECRET: 16-256 characters A-Z a-z 0-9 _ -");
  await must("setWebhook", { url: `${base}api/webhook`, secret_token: secret, allowed_updates: ["message", "callback_query"], max_connections: 40 });
  for (const [lang, commands] of Object.entries(SETUP_COMMANDS)) {
    await must("setMyCommands", { commands, ...(lang === "default" ? {} : { language_code: lang }) });
  }
  await must("setChatMenuButton", { menu_button: { type: "web_app", text: "UWED", web_app: { url: app(base, "uz") } } });
  await show();
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
