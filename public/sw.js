"use strict";
// Keeps the last working copy of the app and the timetable for a bad connection.
// Online, everything still comes from the network, so a new deploy shows at once.
const CACHE = "uwed-v1";
const PAGE_TIMEOUT_MS = 5000;
const pagesFromCache = new Set(); // pages opened from the saved copy take their scripts from it too

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

/** Save what the first visit has already loaded without this worker. */
self.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "save" || !Array.isArray(event.data.urls)) return;
  event.waitUntil((async () => {
    for (const url of event.data.urls) {
      const key = cacheKey(new Request(url));
      if (key) await fromNetwork(new Request(url), key).catch(() => null);
    }
  })());
});

/** What may be stored, and under which address. Personal answers are never stored. */
function cacheKey(request) {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  if (url.origin === "https://telegram.org") return url.pathname === "/js/telegram-web-app.js" ? request.url : null;
  if (url.origin !== self.location.origin) return null;
  if (url.pathname.startsWith("/api/")) return url.pathname === "/api/uwed" && url.searchParams.get("action") === "snapshot" ? request.url : null;
  if (/^\/admin/.test(url.pathname)) return null;
  // The address may carry a sign-in token, so the page is stored without it.
  if (url.pathname === "/" || url.pathname === "/index.html") return `${url.origin}/`;
  return /\.(js|css|json|jpg|png|svg|webmanifest)$/.test(url.pathname) ? url.origin + url.pathname : null;
}

async function fromNetwork(request, key) {
  const res = await fetch(request);
  if (res.ok || res.type === "opaque") (await caches.open(CACHE)).put(key, res.clone()).catch(() => null);
  return res;
}

const saved = async (key) => (await caches.open(CACHE)).match(key);

async function answer(event, key) {
  const page = event.request.mode === "navigate";
  if (!page && pagesFromCache.has(event.clientId)) {
    const copy = await saved(key);
    if (copy) return copy;
  }
  const network = fromNetwork(event.request, key);
  event.waitUntil(network.catch(() => null));
  try {
    if (!page) {
      const res = await network;
      return res.status >= 500 ? (await saved(key)) || res : res;
    }
    const copy = await saved(key);
    if (!copy) return await network;
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, PAGE_TIMEOUT_MS); });
    const res = await Promise.race([network, late]);
    clearTimeout(timer);
    if (res && res.status < 500) return res;
    pagesFromCache.add(event.resultingClientId);
    return copy;
  } catch (e) {
    const copy = await saved(key);
    if (!copy) throw e;
    if (page) pagesFromCache.add(event.resultingClientId);
    return copy;
  }
}

self.addEventListener("fetch", (event) => {
  const key = cacheKey(event.request);
  if (key) event.respondWith(answer(event, key));
});
