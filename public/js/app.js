function getTashkentNow() {
  return new Date(Date.now() + 5 * 3600 * 1000);
}

/** The class going on now, or the next one. After Saturday's classes that is Monday. */
function detectCurrentSlotAndDay() {
  const t = T();
  const now = getTashkentNow();
  const wday = now.getUTCDay(); // 0 is Sunday, a day without classes
  const time = now.toISOString().slice(11, 16);
  const dateIn = (days) => new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10);

  if (wday !== 0) {
    const cur = STATE.slots.find((s) => time >= s.start_time && time <= s.end_time);
    if (cur) return { day: wday, date: dateIn(0), slot: Number(cur.id), label: t.statusOngoing(cur.id, cur.start_time, cur.end_time), isOngoing: true };
    const next = STATE.slots.find((s) => time < s.start_time);
    if (next) return { day: wday, date: dateIn(0), slot: Number(next.id), label: t.statusNext(next.id, next.start_time, next.end_time), isOngoing: false };
  }
  const nextDay = wday < 6 ? wday + 1 : 1;
  const first = STATE.slots[0];
  return { day: nextDay, date: dateIn(wday === 6 ? 2 : 1), slot: Number(first.id), label: t.statusEnded(t.daysShort[nextDay], first.start_time), isOngoing: false };
}

function renderMaintenanceScreen() {
  const curLang = STATE.lang || "uz";
  const maintTexts = {
    uz: {
      badge: "REJAVIY TEXNIK SOZLASH",
      title: "Texnik profilaktika",
      sub: "UWED Helpdesk tizimida yangilanish va optimallashtirish ishlari olib borilmoqda.",
      desc: "Hurmatli talaba! Ayni damda serverlarimizda rejaviy yangilanish va tizimni kuchaytirish ishlari ketmoqda. Shu sababli Mini App faoliyati vaqtinça tõxtatildi.",
      feature1: "🚀 Yangi imkoniyatlar va tezkor qidiruv",
      feature2: "⚡️ Barqaror 24/7 server infratuzilmasi",
      feature3: "🔒 Shaxsiy ma’lumotlar xavfsizligi",
      note: "Tez orada tõliq hajmda işga tuşiriladi. Sabringiz uchun minnatdormiz!",
      btnRetry: "🔄 Qayta tekşiriş",
      btnBot: "💬 Botga õtiş",
    },
    ru: {
      badge: "ПЛАНОВЫЕ ТЕХНИЧЕСКИЕ РАБОТЫ",
      title: "Технические работы",
      sub: "Ведутся работы по обновлению и оптимизации сервиса UWED Helpdesk.",
      desc: "Уважаемый студент! В настоящее время на серверах сервиса проводится плановое обновление инфраструктуры. Доступ к Mini App временно ограничен.",
      feature1: "🚀 Новые возможности и быстрый поиск",
      feature2: "⚡️ Высокая скорость и стабильность 24/7",
      feature3: "🔒 Защита данных и конфиденциальность",
      note: "Совсем скоро сервис вернётся в полноценный режим. Спасибо за понимание!",
      btnRetry: "🔄 Проверить снова",
      btnBot: "💬 Открыть бота",
    },
    en: {
      badge: "SCHEDULED SYSTEM MAINTENANCE",
      title: "Under Maintenance",
      sub: "UWED Helpdesk is currently undergoing scheduled updates and optimizations.",
      desc: "Dear student! We are upgrading our campus server infrastructure. Mini App access is temporarily paused during this maintenance window.",
      feature1: "🚀 New features and instantaneous search",
      feature2: "⚡️ High-speed 24/7 server reliability",
      feature3: "🔒 Privacy and data protection",
      note: "The service will resume shortly. Thank you for your patience!",
      btnRetry: "🔄 Check Again",
      btnBot: "💬 Open Bot",
    },
  };

  const mt = maintTexts[curLang] || maintTexts.uz;

  document.body.innerHTML = `
    <div style="min-height: 100vh; display: flex; flex-direction: column; justify-content: center; align-items: center; padding: 24px 18px; text-align: center; background: radial-gradient(circle at top, #0f172a 0%, #030712 100%); color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
      <div style="position: absolute; top: 16px; display: flex; gap: 8px; z-index: 10;">
        <button onclick="setMaintLang('uz')" style="background:${curLang==='uz'?'rgba(56,189,248,0.2)':'rgba(255,255,255,0.06)'}; border:1px solid ${curLang==='uz'?'#38bdf8':'rgba(255,255,255,0.1)'}; color:${curLang==='uz'?'#38bdf8':'#94a3b8'}; padding:4px 10px; border-radius:14px; font-size:12px; font-weight:700; cursor:pointer;">UZ</button>
        <button onclick="setMaintLang('ru')" style="background:${curLang==='ru'?'rgba(56,189,248,0.2)':'rgba(255,255,255,0.06)'}; border:1px solid ${curLang==='ru'?'#38bdf8':'rgba(255,255,255,0.1)'}; color:${curLang==='ru'?'#38bdf8':'#94a3b8'}; padding:4px 10px; border-radius:14px; font-size:12px; font-weight:700; cursor:pointer;">RU</button>
        <button onclick="setMaintLang('en')" style="background:${curLang==='en'?'rgba(56,189,248,0.2)':'rgba(255,255,255,0.06)'}; border:1px solid ${curLang==='en'?'#38bdf8':'rgba(255,255,255,0.1)'}; color:${curLang==='en'?'#38bdf8':'#94a3b8'}; padding:4px 10px; border-radius:14px; font-size:12px; font-weight:700; cursor:pointer;">EN</button>
      </div>

      <div style="background: rgba(30, 41, 59, 0.7); border: 1px solid rgba(148, 163, 184, 0.18); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); border-radius: 24px; padding: 32px 22px; max-width: 420px; width: 100%; box-shadow: 0 20px 40px rgba(0,0,0,0.5);">
        <div style="width: 72px; height: 72px; margin: 0 auto 18px; border-radius: 20px; background: linear-gradient(135deg, rgba(244,63,94,0.18), rgba(251,113,133,0.08)); border: 1px solid rgba(244,63,94,0.3); display: flex; align-items: center; justify-content: center; font-size: 34px;">
          🛠️
        </div>
        
        <div style="display: inline-block; padding: 4px 12px; border-radius: 12px; background: rgba(244,63,94,0.15); border: 1px solid rgba(244,63,94,0.3); color: #fb7185; font-size: 11px; font-weight: 800; letter-spacing: 0.5px; margin-bottom: 12px;">
          ${mt.badge}
        </div>

        <h2 style="font-size: 22px; font-weight: 800; margin-bottom: 8px; color: #fff;">${mt.title}</h2>
        <p style="font-size: 13.5px; color: #94a3b8; line-height: 1.5; margin-bottom: 18px;">${mt.sub}</p>

        <div style="background: rgba(15, 23, 42, 0.6); border: 1px solid rgba(255,255,255,0.06); border-radius: 16px; padding: 14px; text-align: left; margin-bottom: 20px;">
          <div style="font-size: 12.5px; color: #cbd5e1; line-height: 1.5; margin-bottom: 12px;">${mt.desc}</div>
          <div style="font-size: 12px; color: #38bdf8; margin-bottom: 5px; font-weight: 600;">${mt.feature1}</div>
          <div style="font-size: 12px; color: #38bdf8; margin-bottom: 5px; font-weight: 600;">${mt.feature2}</div>
          <div style="font-size: 12px; color: #38bdf8; font-weight: 600;">${mt.feature3}</div>
        </div>

        <p style="font-size: 11.5px; color: #64748b; margin-bottom: 20px;">${mt.note}</p>

        <div style="display: flex; gap: 10px;">
          <button onclick="location.reload()" style="flex: 1; padding: 12px 14px; border-radius: 14px; background: linear-gradient(135deg, #0284c7, #0ea5e9); color: #fff; font-weight: 700; font-size: 13.5px; border: none; cursor: pointer;">
            ${mt.btnRetry}
          </button>
          <button onclick="if(window.Telegram&&Telegram.WebApp)Telegram.WebApp.close();else location.href='https://t.me/uwedhelpdesk_bot';" style="padding: 12px 16px; border-radius: 14px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.12); color: #fff; font-weight: 700; font-size: 13.5px; cursor: pointer;">
            ${mt.btnBot}
          </button>
        </div>
      </div>

      <div style="margin-top: 24px; font-size: 11px; color: #475569; font-weight: 600;">
        UWED Helpdesk • University of World Economy and Diplomacy
      </div>
    </div>
  `;
}

window.setMaintLang = function(l) {
  STATE.lang = l;
  localStorage.setItem("uwed_lang", l);
  renderMaintenanceScreen();
};

window.quickToggleMaintFromMiniApp = async function() {
  if (!confirm(T().maintOpenConfirm)) return;
  try {
    const res = await api("/api/telemetry", { body: { action: "admin_toggle_maintenance", enabled: false } });
    if (!res.success) throw new ApiError("server");
    showToast(T().maintOpened);
    setTimeout(() => location.reload(), 900);
  } catch (e) {
    showToast(`⚠️ ${apiErrorText(e)}`);
  }
};

function readJson(key, fallback = null) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch (_) {
    return fallback;
  }
}

function syncLocalMoodleToServer(parsed) {
  if (!parsed || !parsed.token || !hasTelegramIdentity()) return;
  apiQuiet("/api/telemetry?action=sync_moodle", {
    moodle: {
      token: parsed.token,
      username: (parsed.me && parsed.me.username) || "",
      fullname: (parsed.me && parsed.me.fullname) || "",
      userid: (parsed.me && parsed.me.userid) || null,
      verified: true,
      courses: parsed.courses || [],
      deadlines: parsed.deadlines || [],
      grades: parsed.grades || [],
    },
  });
}

/** Rendering of one section must never stop the others. */
function safely(name, fn) {
  try {
    return fn();
  } catch (e) {
    console.error(`${name} failed:`, e);
    return undefined;
  }
}

function openGate() {
  if (STATE.isBlocked || STATE.isMaintenanceBlocked) return;
  const gate = document.getElementById("uwedAccessGate");
  if (gate) gate.remove();
}

function showBlockedScreen() {
  STATE.isBlocked = true;
  document.body.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;padding:24px;text-align:center;background:#0b1120;color:#fb7185;font-weight:800;font-size:17px;gap:10px;"><div style="font-size:44px;">🚫</div><div>${T().blockedTitle}</div></div>`;
}

/** Notification switches and times come from the server: the bot can change them too. */
function hydratePrefs(m) {
  const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = val !== false; };
  setChk("chkNotifyClasses", m.notify_classes);
  setChk("chkNotifyDeadlines", m.notify_deadlines);
  setChk("chkNotifyGrades", m.notify_grades);
  setChk("chkNotifyMorning", m.morning_digest);
  STATE.digestTime = m.morning_digest_time || localStorage.getItem("uwed_digest_time") || "07:45";
  STATE.leadTimeMins = Number(m.lead_time_mins) || Number(localStorage.getItem("uwed_lead_mins")) || 20;
  syncDigestTimeUI(STATE.digestTime, STATE.leadTimeMins);
}

function applyPublicState(data) {
  STATE.verified = Boolean(data.verified);
  STATE.isAdmin = Boolean(data.is_admin); // the server decides; it checks every admin action again
  if (data.is_blocked) return showBlockedScreen();
  if (data.maintenance_mode && !STATE.isAdmin) {
    STATE.isMaintenanceBlocked = true;
    return renderMaintenanceScreen();
  }
  document.getElementById("adminMaintBanner").style.display = data.maintenance_mode ? "flex" : "none";
  document.getElementById("btnToggleAddEvent").style.display = STATE.isAdmin ? "inline-flex" : "none";

  if (data.preferred_lang && I18N[data.preferred_lang] && !new URLSearchParams(window.location.search).get("lang")) {
    STATE.lang = data.preferred_lang;
    localStorage.setItem("uwed_lang", data.preferred_lang);
  }
  STATE.roomReports = data.room_reports || {};
  STATE.campusEvents = data.campus_events || [];
  if (Array.isArray(data.tracked_channels) && data.tracked_channels.length) STATE.trackedChannels = data.tracked_channels;
  // Without a signed identity the server knows no personal list; keep the local one.
  STATE.attendingEvents = data.verified && Array.isArray(data.attending_events) ? data.attending_events : readJson("uwed_attending_events", []);
  STATE.serverMoodle = data.my_moodle || { connected: false };

  // Moodle was connected on this device before the bot learned about it. If the
  // bot has seen it already, the user has disconnected it there: respect that.
  const localMoodle = readJson("uwed_moodle_cache");
  if (localMoodle && localMoodle.ok && localMoodle.token && data.verified && !STATE.serverMoodle.connected && !STATE.serverMoodle.updated_at) {
    syncLocalMoodleToServer(localMoodle);
    STATE.serverMoodle.connected = true;
  }
  hydratePrefs(STATE.serverMoodle);

  document.getElementById("bentoEventsBadge").textContent = `${STATE.campusEvents.length} LIVE`;
  const sub = data.my_subscription;
  if (sub && !localStorage.getItem("uwed_pinned_profile")) {
    localStorage.setItem("uwed_pinned_profile", JSON.stringify({ kind: sub.kind, id: sub.target_id, title: sub.title }));
  }
}

/** Load reports, events and personal settings. False when the server gave no answer. */
async function loadPublicCampusState() {
  try {
    const data = await api(`/api/telemetry?action=public_state&uid=${encodeURIComponent(getCurrentUser().id)}`, { timeout: 12000 });
    if (!data.success) return false;
    applyPublicState(data);
    return true;
  } catch (e) {
    console.warn("public state unavailable:", e.code || e);
    if (!STATE.attendingEvents.length) STATE.attendingEvents = readJson("uwed_attending_events", []);
    return false;
  }
}

function mapRoom(r) {
  const name = r.name || r.room_name || "";
  const number = r.number || r.room_number || "";
  const type = r.type || r.room_type || "PRACTICE";
  let floor = r.floor !== undefined && r.floor !== null ? Number(r.floor) : null;
  if (floor === null && /^\d/.test(number)) floor = parseInt(number.charAt(0), 10);
  const building = r.building || (name ? name.charAt(0).toUpperCase() : "A");
  return { ...r, name, room_name: name, number, room_number: number, type, room_type: type, building, floor, capacity: r.capacity || 30 };
}

/** Rooms, teachers and the week's timetable; falls back to the file shipped with the app. */
async function loadTimetable() {
  const [baseRes, evRes, campusRes] = await Promise.all([
    apiJson("/api/uwed?action=snapshot&light=1"),
    apiJson("/api/uwed?action=snapshot&only=events"),
    apiJson("/campus_data.json"),
  ]);
  const hasRooms = (s) => Boolean(s && Array.isArray(s.rooms) && s.rooms.length);
  const hasEvents = (s) => Boolean(s && s.events && (Object.keys(s.events).length || s.no_classes));
  const fallback = hasRooms(baseRes) && hasEvents(evRes) ? null : await apiJson("/snapshot.json");
  const base = hasRooms(baseRes) ? baseRes : fallback || {};
  const events = hasEvents(evRes) ? evRes : fallback || {};

  if (base.slots && base.slots.length) STATE.slots = base.slots;
  STATE.rooms = (base.rooms || []).map(mapRoom);
  STATE.teachers = base.teachers || [];
  STATE.campusData = campusRes || STATE.campusData || {};
  STATE.eventsByRoom = events.events || {};
  STATE.eventsLoaded = Boolean(events.events);
  STATE.snapshotInfo = { updatedAt: events.updated_at || null, monday: events.week_monday || null, noClasses: Boolean(events.no_classes) };
}

const TAB_NAMES = ["home", "rooms", "events", "exams", "teachers", "students", "overlap", "map", "feedback", "moodle", "gpa", "opps", "docs", "lf", "profile"];

async function initApp({ keepTab = false } = {}) {
  const urlParams = new URLSearchParams(window.location.search);
  const qLang = urlParams.get("lang");
  if (qLang && I18N[qLang] && !keepTab) {
    STATE.lang = qLang;
    localStorage.setItem("uwed_lang", qLang);
  }
  // Apply the language while the loading screen still covers the page.
  safely("translations", applyTranslations);

  const u = getCurrentUser();
  for (const id of ["fbContactInput", "lfContactInput"]) {
    const el = document.getElementById(id);
    if (u.username && el && !el.value) el.value = `@${u.username}`;
  }
  const evDateEl = document.getElementById("evDateInput");
  if (evDateEl) evDateEl.value = getTashkentNow().toISOString().slice(0, 10);

  // On a slow network show the interface with loading placeholders instead of a spinner.
  const gateTimer = setTimeout(openGate, 3500);
  const [online] = await Promise.all([
    loadPublicCampusState(),
    loadTimetable().catch((e) => console.error("timetable load failed:", e)),
  ]);
  clearTimeout(gateTimer);
  if (STATE.isBlocked || STATE.isMaintenanceBlocked) return;

  const cur = detectCurrentSlotAndDay();
  STATE.day = cur.day;
  STATE.selectedDateStr = cur.date;
  STATE.slot = cur.slot;
  STATE.serverReachable = online;
  safely("translations", applyTranslations); // renders every visible section
  renderStatusNotice();
  openGate();

  trackEvent("open_app", STATE.lang);
  // This week's exams and special sessions, so that an exam room is never shown as free.
  overlaySpecialsIntoRooms().catch((e) => console.warn("specials unavailable:", e));
  if (localStorage.getItem("uwed_pinned_profile")) loadPinnedScheduleEvents().then(renderHomeDashboard);

  const qTab = urlParams.get("tab");
  if (!keepTab && TAB_NAMES.includes(qTab)) switchTab(qTab);
}

/** One line under the header: offline, old data, holidays or nothing. */
function renderStatusNotice() {
  const el = document.getElementById("statusNotice");
  if (!el) return;
  const t = T();
  const info = STATE.snapshotInfo || {};
  const updated = Number(info.updatedAt) || 0; // epoch milliseconds
  const when = updated ? new Date(updated + 5 * 3600000).toISOString().slice(5, 16).replace(/(\d+)-(\d+)T/, "$2.$1 ") : "";
  let text = "";
  if (navigator.onLine === false || STATE.serverReachable === false) text = t.noticeOffline(when);
  else if (info.noClasses) text = t.noticeNoClasses;
  else if (updated && Date.now() - updated > 48 * 3600000) text = t.noticeOldData(when);
  el.textContent = text;
  el.style.display = text ? "block" : "none";
}
window.addEventListener("offline", renderStatusNotice);
window.addEventListener("online", () => {
  loadPublicCampusState().then((ok) => {
    STATE.serverReachable = ok;
    renderStatusNotice();
  });
});

/** Admin: collect the timetable from the university site right now. */
async function requestCampusSyncFromMiniApp() {
  showToast(T().syncStarted);
  try {
    const res = await api("/api/telemetry?action=cron_refresh&force=1", { body: {}, timeout: 60000 });
    const job = (res.jobs || {}).snapshot || {};
    showToast(job.error ? `⚠️ ${job.error}` : T().syncDone);
  } catch (e) {
    showToast(`⚠️ ${apiErrorText(e)}`);
  }
}
