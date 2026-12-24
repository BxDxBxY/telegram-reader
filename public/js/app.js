function getTashkentNow() {
  return new Date(Date.now() + 5 * 3600 * 1000);
}

function detectCurrentSlotAndDay() {
  const t = T();
  const now = getTashkentNow();
  let wday = now.getUTCDay();
  if (wday === 0) wday = 1;
  const hh = String(now.getUTCHours()).padStart(2, "0");
  const mm = String(now.getUTCMinutes()).padStart(2, "0");
  const curHM = `${hh}:${mm}`;

  for (const s of STATE.slots) {
    if (curHM >= s.start_time && curHM <= s.end_time) {
      return { day: wday, slot: Number(s.id), label: t.statusOngoing(s.id, s.start_time, s.end_time), isOngoing: true };
    }
  }
  for (const s of STATE.slots) {
    if (curHM < s.start_time) {
      return { day: wday, slot: Number(s.id), label: t.statusNext(s.id, s.start_time, s.end_time), isOngoing: false };
    }
  }
  const nextDay = wday < 6 ? wday + 1 : 1;
  const s0 = STATE.slots[0];
  return {
    day: nextDay,
    slot: Number(s0.id),
    label: t.statusEnded(t.daysShort[nextDay], s0.start_time),
    isOngoing: false,
  };
}

function renderMaintenanceScreen() {
  const curLang = STATE.lang || "uz";
  const maintTexts = {
    uz: {
      badge: "REJAVIY TEXNIK SOZLASH",
      title: "Texnik profilaktika",
      sub: "UWED Helpdesk tizimida yangilanish va optimallashtirish ishlari olib borilmoqda.",
      desc: "Hurmatli talaba! Ayni damda serverlarimizda rejaviy yangilanish va tizimni kuchaytirish ishlari ketmoqda. Shu sababli Mini App faoliyati vaqtincha to‘xtatildi.",
      feature1: "🚀 Yangi imkoniyatlar va tezkor qidiruv",
      feature2: "⚡️ Barqaror 24/7 server infratuzilmasi",
      feature3: "🔒 Shaxsiy ma’lumotlar xavfsizligi",
      note: "Tez orada to‘liq hajmda ishga tushiriladi. Sabringiz uchun minnatdormiz!",
      btnRetry: "🔄 Qayta tekshirish",
      btnBot: "💬 Botga o‘tish",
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

  const t = maintTexts[curLang] || maintTexts.uz;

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
          ${t.badge}
        </div>

        <h2 style="font-size: 22px; font-weight: 800; margin-bottom: 8px; color: #fff;">${t.title}</h2>
        <p style="font-size: 13.5px; color: #94a3b8; line-height: 1.5; margin-bottom: 18px;">${t.sub}</p>

        <div style="background: rgba(15, 23, 42, 0.6); border: 1px solid rgba(255,255,255,0.06); border-radius: 16px; padding: 14px; text-align: left; margin-bottom: 20px;">
          <div style="font-size: 12.5px; color: #cbd5e1; line-height: 1.5; margin-bottom: 12px;">${t.desc}</div>
          <div style="font-size: 12px; color: #38bdf8; margin-bottom: 5px; font-weight: 600;">${t.feature1}</div>
          <div style="font-size: 12px; color: #38bdf8; margin-bottom: 5px; font-weight: 600;">${t.feature2}</div>
          <div style="font-size: 12px; color: #38bdf8; font-weight: 600;">${t.feature3}</div>
        </div>

        <p style="font-size: 11.5px; color: #64748b; margin-bottom: 20px;">${t.note}</p>

        <div style="display: flex; gap: 10px;">
          <button onclick="location.reload()" style="flex: 1; padding: 12px 14px; border-radius: 14px; background: linear-gradient(135deg, #0284c7, #0ea5e9); color: #fff; font-weight: 700; font-size: 13.5px; border: none; cursor: pointer;">
            ${t.btnRetry}
          </button>
          <button onclick="if(window.Telegram&&Telegram.WebApp)Telegram.WebApp.close();else location.href='https://t.me/uwedhelpdesk_bot';" style="padding: 12px 16px; border-radius: 14px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.12); color: #fff; font-weight: 700; font-size: 13.5px; cursor: pointer;">
            ${t.btnBot}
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
  if (!confirm("Haqiqatan ham bot va Mini Appni barcha talabalar uchun ochmoqchimisiz?")) return;
  try {
    const res = await fetch("/api/telemetry", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Tg-Init-Data": tg && tg.initData ? tg.initData : "",
      },
      body: JSON.stringify({
        action: "admin_toggle_maintenance",
        enabled: false,
        initData: tg && tg.initData ? tg.initData : "",
      }),
    }).then((r) => r.json());
    if (res && res.success) {
      alert("✅ Bot va Mini App barcha talabalar uchun ochildi!");
      location.reload();
    }
  } catch (e) {
    alert("Xatolik yuz berdi: " + e.message);
  }
};

function syncLocalMoodleToServer(parsed) {
  if (!parsed || !parsed.token) return;
  const u = getCurrentUser();
  const moodlePayload = {
    token: parsed.token,
    username: (parsed.me && parsed.me.username) || "",
    fullname: (parsed.me && parsed.me.fullname) || "",
    userid: (parsed.me && parsed.me.userid) || null,
    verified: true,
    courses: parsed.courses || [],
    deadlines: parsed.deadlines || [],
    grades: parsed.grades || [],
  };
  fetch("/api/telemetry?action=sync_moodle", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(tg && tg.initData ? { "X-Tg-Init-Data": tg.initData } : {}),
    },
    body: JSON.stringify({
      user: u,
      initData: tg && tg.initData ? tg.initData : "",
      moodle: moodlePayload,
    }),
  }).catch(() => {});
}

async function loadPublicCampusState(keepGateOpen = false) {
  try {
    const u = getCurrentUser();
    const res = await fetch(`/api/telemetry?action=public_state&uid=${encodeURIComponent(u.id)}`, {
      headers: tg && tg.initData ? { "X-Tg-Init-Data": tg.initData } : {},
    });
    const data = await res.json();
    if (data.is_blocked) {
      STATE.isBlocked = true;
      document.body.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;padding:24px;text-align:center;background:#0b1120;color:#fb7185;font-weight:800;font-size:17px;gap:10px;"><div style="font-size:44px;">🚫</div><div>Доступ ограничен администратором UWED Helpdesk</div><div style="font-size:12px;color:#94a3b8;font-weight:500;">Access Restricted</div></div>`;
      return;
    }
    if (data.success) {
      STATE.isAdmin = Boolean(
        data.is_admin ||
          String(u.id) === "6906730753" ||
          String(u.username || "").toLowerCase() === "bxdxbxy"
      );

      // STRICT RESTRICTION: Block regular students from using Mini App if maintenance mode is ON!
      if (data.maintenance_mode && !STATE.isAdmin) {
        STATE.isMaintenanceBlocked = true;
        renderMaintenanceScreen();
        return;
      }

      if (data.maintenance_mode && STATE.isAdmin) {
        const adminBanner = document.getElementById("adminMaintBanner");
        if (adminBanner) adminBanner.style.display = "flex";
      }
      const addEvBtn = document.getElementById("btnToggleAddEvent");
      if (addEvBtn) addEvBtn.style.display = STATE.isAdmin ? "inline-flex" : "none";

      if (
        data.preferred_lang &&
        I18N[data.preferred_lang] &&
        !(new URLSearchParams(window.location.search).get("lang")) &&
        STATE.lang !== data.preferred_lang
      ) {
        STATE.lang = data.preferred_lang;
        localStorage.setItem("uwed_lang", data.preferred_lang);
      }
      STATE.roomReports = data.room_reports || {};
      STATE.campusEvents = data.campus_events || [];
      STATE.trackedChannels = Array.isArray(data.tracked_channels) && data.tracked_channels.length
        ? data.tracked_channels
        : ["uwed_official"];
      STATE.attendingEvents = Array.isArray(data.attending_events) ? data.attending_events : [];
      STATE.snapshotMeta = data.campus_snapshot_meta || null;
      STATE.serverMoodle = data.my_moodle || { connected: false };
      checkCampusWifiConnectivity();

      // Auto-sync local Moodle connection to Bot backend if Bot doesn't have it yet!
      try {
        const localMdlRaw = localStorage.getItem("uwed_moodle_cache");
        if (localMdlRaw) {
          const parsedMdl = JSON.parse(localMdlRaw);
          if (parsedMdl && parsedMdl.ok && parsedMdl.token && !STATE.serverMoodle.connected) {
            syncLocalMoodleToServer(parsedMdl);
            STATE.serverMoodle.connected = true;
          }
        }
      } catch (_) {}

      // Hydrate notification toggles & custom digest/lead times from server state
      if (STATE.serverMoodle) {
        const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = val !== false; };
        setChk("chkNotifyClasses", STATE.serverMoodle.notify_classes);
        setChk("chkNotifyDeadlines", STATE.serverMoodle.notify_deadlines);
        setChk("chkNotifyGrades", STATE.serverMoodle.notify_grades);
        setChk("chkNotifyMorning", STATE.serverMoodle.morning_digest);
        const dt = STATE.serverMoodle.morning_digest_time || localStorage.getItem("uwed_digest_time") || "07:45";
        const lt = Number(STATE.serverMoodle.lead_time_mins) || Number(localStorage.getItem("uwed_lead_mins")) || 20;
        STATE.digestTime = dt;
        STATE.leadTimeMins = lt;
        syncDigestTimeUI(dt, lt);
      }

      const bBadge = document.getElementById("bentoEventsBadge");
      if (bBadge) bBadge.textContent = `${STATE.campusEvents.length} LIVE`;
      if (data.my_subscription && !localStorage.getItem("uwed_pinned_profile")) {
        localStorage.setItem(
          "uwed_pinned_profile",
          JSON.stringify({
            kind: data.my_subscription.kind,
            id: data.my_subscription.target_id,
            title: data.my_subscription.title,
          })
        );
        renderSavedProfileBanner();
      }
      if (!keepGateOpen) {
        try { applyTranslations(); } catch (_) {}
        try { renderHomeDashboard(); } catch (_) {}
        try { renderRoomsTab(); } catch (_) {}
        try { renderEventsTab(); } catch (_) {}
      }
    }
  } catch (_) {
  } finally {
    if (!keepGateOpen && !STATE.isBlocked) {
      const gate = document.getElementById("uwedAccessGate");
      if (gate) gate.remove();
    }
  }
}

async function initApp() {
  const urlParams = new URLSearchParams(window.location.search);
  const qLang = urlParams.get("lang");
  if (qLang && I18N[qLang]) {
    STATE.lang = qLang;
    localStorage.setItem("uwed_lang", qLang);
  }

  // Apply user's saved/URL language IMMEDIATELY while opaque gate is still covering UI (zero Uzbek flash!)
  try { applyTranslations(); } catch (_) {}

  const u = getCurrentUser();
  const fbEl = document.getElementById("fbContactInput");
  if (u.username && fbEl && !fbEl.value) fbEl.value = `@${u.username}`;
  const lfEl = document.getElementById("lfContactInput");
  if (u.username && lfEl && !lfEl.value) lfEl.value = `@${u.username}`;
  const evDateEl = document.getElementById("evDateInput");
  if (evDateEl) evDateEl.value = getTashkentNow().toISOString().slice(0, 10);

  // Safety timer: never keep access gate stuck longer than 3.5s even on slow mobile networks
  const gateTimer = setTimeout(() => {
    if (!STATE.isBlocked && !STATE.isMaintenanceBlocked) {
      const gate = document.getElementById("uwedAccessGate");
      if (gate) gate.remove();
    }
  }, 3500);

  // 0) STRICT ACCESS GATE FIRST: check blocklist, maintenance & preferred_lang
  await loadPublicCampusState(true);
  if (STATE.isBlocked || STATE.isMaintenanceBlocked) {
    clearTimeout(gateTimer);
    return;
  }

  // Re-apply translations now that server preferred_lang is known (still behind gate!)
  try { applyTranslations(); } catch (_) {}

  try {
    const fetchJson = async (url, tries = 2) => {
      for (let i = 0; i < tries; i++) {
        try {
          const r = await fetch(url, { cache: "no-store" });
          if (r.ok) return await r.json();
        } catch (_) {}
        await new Promise((res) => setTimeout(res, 350));
      }
      return null;
    };
    const mapRoom = (r) => {
      const name = r.name || r.room_name || "";
      const number = r.number || r.room_number || "";
      const type = r.type || r.room_type || "PRACTICE";
      let fl = r.floor !== undefined && r.floor !== null ? Number(r.floor) : null;
      if (fl === null && number && /^\d/.test(number)) {
        fl = parseInt(number.charAt(0), 10);
      }
      const building = r.building || (name ? name.charAt(0).toUpperCase() : "A");
      return {
        ...r, name, room_name: name, number, room_number: number,
        type, room_type: type, building, floor: fl, capacity: r.capacity || 30,
      };
    };

    // Load base rooms + events + campusData IN PARALLEL so free count is accurate on the VERY FIRST paint (never flashes 129!)
    const [baseRes, evRes, campusRes] = await Promise.all([
      fetchJson("/api/uwed?action=snapshot&light=1"),
      fetchJson("/api/uwed?action=snapshot&only=events"),
      fetchJson("/campus_data.json"),
    ]);

    let base = baseRes;
    if (!base || !Array.isArray(base.rooms) || !base.rooms.length) {
      base = (await fetchJson("/snapshot.json")) || {};
    }
    if (base.slots && base.slots.length) STATE.slots = base.slots;
    STATE.rooms = (base.rooms || []).map(mapRoom);
    STATE.teachers = base.teachers || [];
    STATE.campusData = campusRes || {};
    if (evRes && evRes.events && Object.keys(evRes.events).length) {
      STATE.eventsByRoom = evRes.events;
      STATE.eventsLoaded = true;
    } else if (base.events && typeof base.events === "object" && Object.keys(base.events).length) {
      STATE.eventsByRoom = base.events;
      STATE.eventsLoaded = true;
    } else {
      // Fallback to static snapshot.json events if live events endpoint failed
      const staticSnap = await fetchJson("/snapshot.json", 1);
      if (staticSnap && staticSnap.events) {
        STATE.eventsByRoom = staticSnap.events;
        STATE.eventsLoaded = true;
      }
    }
  } catch (e) {
    console.error("Data load error:", e);
  }

  const cur = detectCurrentSlotAndDay();
  STATE.day = cur.day;
  STATE.slot = cur.slot;
  try { applyTranslations(); } catch (e) { console.error("applyTranslations error:", e); }
  try { renderHomeDashboard(); } catch (_) {}
  try { renderRoomsTab(); } catch (_) {}
  try { renderEventsTab(); } catch (_) {}

  clearTimeout(gateTimer);
  if (!STATE.isBlocked && !STATE.isMaintenanceBlocked) {
    const gate = document.getElementById("uwedAccessGate");
    if (gate) gate.remove();
  } else {
    return;
  }

  trackEvent("open_app", STATE.lang);
  // Overlay this week's exams / special sessions onto the room grid in the
  // background so free-room counts never mark an exam room as free.
  overlaySpecialsIntoRooms().catch(() => {});
  // Background sync of pinned student schedule so Bot class reminders always have exact classes
  if (localStorage.getItem("uwed_pinned_profile")) {
    loadPinnedScheduleEvents().catch(() => {});
  }

  const qTab = urlParams.get("tab");
  if (qTab && ["rooms", "events", "exams", "teachers", "students", "overlap", "feedback", "map", "moodle", "gpa", "opps", "docs", "lf", "profile"].includes(qTab)) {
    switchTab(qTab);
  }
}
