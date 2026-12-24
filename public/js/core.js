const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
if (tg) {
  tg.ready();
  tg.expand();
}

// VRIO & Anti-Copy Protection: Disable context menu & source inspection shortcuts
document.addEventListener("contextmenu", (e) => e.preventDefault());
document.addEventListener("keydown", (e) => {
  if (
    e.key === "F12" ||
    (e.ctrlKey && e.shiftKey && ["I", "J", "C"].includes(e.key.toUpperCase())) ||
    (e.ctrlKey && ["U", "S"].includes(e.key.toUpperCase()))
  ) {
    e.preventDefault();
  }
});

// ── Safe HTML: every value that is not our own markup goes through one of these ──
const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ESC_MAP[c]);
}
// A quoted JS string for inline handlers: onclick="open(${jsArg(id)})"
function jsArg(v) {
  return esc(JSON.stringify(String(v ?? "")));
}
// A link target: only web, mail, phone and local addresses
function safeHref(v) {
  const s = String(v ?? "").trim();
  return /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i.test(s) ? esc(s) : "#";
}

/** Saved on this device; `fallback` when missing or damaged. */
function readJson(key, fallback = null) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch (_) {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn(`${key} not saved:`, e); // storage is full or closed
  }
}

/** Run one step so that its failure does not stop the steps after it. */
function safely(name, fn) {
  try {
    return fn();
  } catch (e) {
    console.error(`${name} failed:`, e);
    return undefined;
  }
}

function haptic(type = "light") {
  try {
    if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred(type);
  } catch (_) { /* an effect, never worth stopping for */ }
}

// Reformed Uzbek Alphabet Converter (A..Z, Õ õ, Ğ ğ, Ş ş, Ç ç; 'ng' stays 'ng'!)
function toNewUz(str) {
  if (!str || STATE.lang !== "uz") return str;
  return String(str)
    .replace(/O['‘ʻʼ`]/g, "Õ")
    .replace(/o['‘ʻʼ`]/g, "õ")
    .replace(/G['‘ʻʼ`]/g, "Ğ")
    .replace(/g['‘ʻʼ`]/g, "ğ")
    .replace(/Sh/g, "Ş")
    .replace(/SH/g, "Ş")
    .replace(/sh/g, "ş")
    .replace(/Ch/g, "Ç")
    .replace(/CH/g, "Ç")
    .replace(/ch/g, "ç")
    .replace(/Ꞑ/g, "NG")
    .replace(/ꞑ/g, "ng");
}

/** The text in the current language; for short phrases used in one place. */
function inLang(ru, uz, en) {
  return STATE.lang === "ru" ? ru : STATE.lang === "en" ? en : uz;
}

// The campus data has Uzbek and Russian names only.
const BUILDING_EN = { A: "Block A", B: "Block B", C: "Block C (teaching building)", D: "Block D", F: "Block F", ECO: "Eco-library", Basseyn: "Swimming pool", KPP: "Entrance", SOK: "Conference hall" };

/** Name of a building or a special room in the current language. */
function placeName(place) {
  return inLang(place.name_ru, toNewUz(place.name_uz), BUILDING_EN[place.code]) || place.name_uz || place.code || "";
}

// ── Who is using the app ──
// Telegram signs the user (initData) when the app opens from an inline button or
// the menu. Reply-keyboard buttons carry no signature, so the bot adds its own
// token to the link; it is taken out of the address at once and kept for this session.
const LAUNCH_TOKEN = (() => {
  try {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get("lt");
    if (fromUrl) {
      sessionStorage.setItem("uwed_launch_token", fromUrl);
      url.searchParams.delete("lt");
      history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
    return fromUrl || sessionStorage.getItem("uwed_launch_token") || "";
  } catch (_) {
    return "";
  }
})();

function identityHeaders() {
  if (tg && tg.initData) return { "X-Tg-Init-Data": tg.initData };
  return LAUNCH_TOKEN ? { "X-Launch-Token": LAUNCH_TOKEN } : {};
}

/** True when the server can link this session to a Telegram account. */
function hasTelegramIdentity() {
  return Boolean((tg && tg.initData) || LAUNCH_TOKEN);
}

function getCurrentUser() {
  const tgUser = tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? tg.initDataUnsafe.user : null;
  const phone = localStorage.getItem("uwed_user_phone") || "";
  if (tgUser) {
    return {
      id: tgUser.id,
      first_name: tgUser.first_name || "",
      last_name: tgUser.last_name || "",
      username: tgUser.username || "",
      language_code: tgUser.language_code || STATE.lang,
      phone,
    };
  }
  if (LAUNCH_TOKEN) return { id: LAUNCH_TOKEN.split(".")[0], first_name: "", username: "", language_code: STATE.lang, phone };
  let guestId = localStorage.getItem("uwed_guest_id");
  if (!guestId) {
    guestId = "web_" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem("uwed_guest_id", guestId);
  }
  return { id: guestId, first_name: "WebUser", username: "", language_code: STATE.lang, phone };
}

// ── Server requests ──
class ApiError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.code = code; // "offline" | "timeout" | "server"
    this.status = status;
  }
}

/**
 * One request to our server; returns the parsed JSON.
 * GETs are repeated once, POSTs never. Throws ApiError when there is no usable
 * answer; a 4xx answer with JSON is returned, so callers can read `error`.
 */
async function api(path, { body, timeout = 20000, keepalive = false } = {}) {
  const personal = Boolean(body) || path.startsWith("/api/telemetry") || path.includes("action=lostfound");
  const payload = body && JSON.stringify(path.startsWith("/api/telemetry") || path.includes("action=lostfound") ? { user: getCurrentUser(), ...body } : body);
  let failure;
  for (let attempt = 0; attempt < (body ? 1 : 2); attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 500));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(path, {
        method: body ? "POST" : "GET",
        headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(personal ? identityHeaders() : {}) },
        body: payload,
        keepalive,
        signal: ctl.signal,
      });
      if (res.status < 500) return await res.json();
      failure = new ApiError("server", res.status);
    } catch (e) {
      failure = new ApiError(e && e.name === "AbortError" ? "timeout" : navigator.onLine === false ? "offline" : "server");
    } finally {
      clearTimeout(timer);
    }
  }
  throw failure;
}

/** A short explanation of a failed request in the current language. */
function apiErrorText(e) {
  const t = T();
  return { offline: t.errOffline, timeout: t.errTimeout, busy: t.errBusy }[e && e.code] || t.errServer;
}

/** Background request: a failure only matters for diagnostics. */
function apiQuiet(path, body) {
  return api(path, { body }).catch((e) => {
    console.warn("background request failed:", path, e.code || e.message);
    return null;
  });
}

// ── Usage statistics: collected and sent in batches ──
const TRACK = { queue: [], timer: null, FLUSH_MS: 15000, MAX: 40 };

function trackEvent(action, detail = "", meta = {}) {
  TRACK.queue.push({ action, detail: String(detail || ""), meta, source: hasTelegramIdentity() ? "miniapp_tg" : "miniapp_web" });
  if (TRACK.queue.length >= 20) flushTracking();
  else if (!TRACK.timer) TRACK.timer = setTimeout(flushTracking, TRACK.FLUSH_MS);
}

function flushTracking() {
  clearTimeout(TRACK.timer);
  TRACK.timer = null;
  if (!TRACK.queue.length) return;
  const batch = TRACK.queue.splice(0, TRACK.MAX);
  api("/api/telemetry", { body: { batch }, keepalive: true }).catch(() => {
    // Keep a bounded tail for the next attempt; statistics are not worth more.
    TRACK.queue = [...batch, ...TRACK.queue].slice(-TRACK.MAX);
  });
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushTracking();
});

function showToast(msg, duration = 2600) {
  try {
    let el = document.getElementById("uwedGlobalToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "uwedGlobalToast";
      el.style.cssText =
        "position:fixed;bottom:86px;left:50%;transform:translateX(-50%);z-index:99999;" +
        "background:rgba(15,23,42,0.94);color:#f8fafc;padding:10px 16px;border-radius:12px;" +
        "font-size:13px;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,0.35);" +
        "border:1px solid rgba(255,255,255,0.14);max-width:88vw;text-align:center;" +
        "pointer-events:none;transition:opacity 0.25s ease;opacity:0;";
      document.body.appendChild(el);
    }
    el.textContent = String(msg || "");
    el.style.opacity = "1";
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => {
      el.style.opacity = "0";
    }, duration);
  } catch (_) { /* an effect, never worth stopping for */ }
}

async function performSystemFix() {
  const btn = document.getElementById("btnHeaderSystemFix");
  if (btn) btn.style.transform = "rotate(360deg)";
  showToast(T().system_fixing);
  try {
    const fixed = await api("/api/uwed?action=system_fix");
    if (!fixed.success) throw new ApiError("server");
    await initApp({ keepTab: true });
    if (STATE.tab === "moodle") refreshMoodleData();
    showToast(T().system_fix_success);
  } catch (e) {
    showToast(`⚠️ ${apiErrorText(e)}`);
  } finally {
    if (btn) setTimeout(() => { btn.style.transform = "none"; }, 500);
  }
}

const BLOCK_FLOORS = {
  A: [1, 2, 3, 4],
  B: [1, 2, 3, 4, 5, 6, 7],
  D: [1, 2, 3, 4],
};
const CLASSROOM_TYPES = new Set(["PRACTICE", "LECTURE", "LANGUAGE_LAB", "COMPUTER"]);
