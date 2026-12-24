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

function haptic(type = "light") {
  try {
    if (tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred(type);
  } catch (_) {}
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

function getCurrentUser() {
  const tgUser = tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? tg.initDataUnsafe.user : null;
  if (tgUser) {
    return {
      id: tgUser.id,
      first_name: tgUser.first_name || "",
      last_name: tgUser.last_name || "",
      username: tgUser.username || "",
      language_code: tgUser.language_code || STATE.lang,
      phone: localStorage.getItem("uwed_user_phone") || "",
    };
  }
  let guestId = localStorage.getItem("uwed_guest_id");
  if (!guestId) {
    guestId = "web_" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem("uwed_guest_id", guestId);
  }
  return {
    id: guestId,
    first_name: "WebUser",
    username: "",
    language_code: STATE.lang,
    phone: localStorage.getItem("uwed_user_phone") || "",
  };
}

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
  } catch (_) {}
}

async function performSystemFix() {
  const btn = document.getElementById("btnHeaderSystemFix");
  if (btn) btn.style.transform = "rotate(360deg)";
  showToast(I18N[STATE.lang]?.system_fixing || "Tizim qayta yuklanmoqda... / Перезапуск...");
  try {
    const res = await fetch("/api/uwed?action=system_fix", {
      headers: { "x-uwed-client": "uwed-helpdesk-v3" }
    });
    await res.json();
    localStorage.removeItem("uwed_slots_cache");
    localStorage.removeItem("uwed_rooms_cache");
    await initApp();
    if (STATE.currentTab === "rooms") renderRoomsTab();
    else if (STATE.currentTab === "home") renderHomeDashboard();
    else if (STATE.currentTab === "moodle") refreshMoodleData();
    showToast(I18N[STATE.lang]?.system_fix_success || "✅ Tizim qayta yuklandi va tiklandi!");
  } catch (err) {
    showToast("⚠️ " + (err.message || "Xatolik yuz berdi"));
  } finally {
    if (btn) setTimeout(() => { btn.style.transform = "none"; }, 500);
  }
}

function trackEvent(action, detail = "", meta = {}, extra = {}) {
  try {
    fetch("/api/telemetry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: getCurrentUser(),
        action,
        detail: String(detail || ""),
        meta,
        source: tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? "miniapp_tg" : "miniapp_web",
        ...extra,
      }),
    }).catch(() => {});
  } catch (_) {}
}

const BLOCK_FLOORS = {
  A: [1, 2, 3, 4],
  B: [1, 2, 3, 4, 5, 6, 7],
  D: [1, 2, 3, 4],
};
const CLASSROOM_TYPES = new Set(["PRACTICE", "LECTURE", "LANGUAGE_LAB", "COMPUTER"]);
