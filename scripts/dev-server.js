#!/usr/bin/env node
"use strict";
// Local copy of the production routing: static files from public/ and api/*.js.
//   node scripts/dev-server.js [port]
// Data lives in memory; without UWED_HELPDESK_TOKEN nothing is sent to Telegram.
const http = require("http");
const fs = require("fs");
const path = require("path");

if (!process.env.STORAGE_BACKEND) process.env.STORAGE_BACKEND = "memory";
const ROOT = path.join(__dirname, "..", "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
const API = { "/api/uwed": "../api/uwed", "/api/telemetry": "../api/telemetry", "/api/webhook": "../api/webhook" };

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8");
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        resolve(raw);
      }
    });
  });
}

function vercelResponse(res) {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { res.setHeader("Content-Type", TYPES[".json"]); res.end(JSON.stringify(o)); return res; };
  res.send = (b) => { res.end(b); return res; };
  return res;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (API[url.pathname]) {
    req.query = Object.fromEntries(url.searchParams);
    req.body = await readBody(req);
    return require(API[url.pathname])(req, vercelResponse(res));
  }
  let file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) return res.writeHead(403).end();
  if (file === ROOT || url.pathname.endsWith("/")) file = path.join(file, "index.html");
  if (!path.extname(file)) file += ".html";
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end("Not found");
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
});

if (require.main === module) {
  const port = Number(process.argv[2]) || 3000;
  server.listen(port, () => console.log(`http://localhost:${port}`));
}
module.exports = server;
