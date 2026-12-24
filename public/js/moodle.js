/* ─── MOODLE UWED MODULE (moodle.uwed.uz Official Mobile API) ─── */
function initMoodleTab() {
  const saved = localStorage.getItem("uwed_moodle_cache");
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.ok) {
        renderMoodleDashboard(parsed);
        return;
      }
    } catch (_) {}
  }
  document.getElementById("moodleLoginCard").style.display = "block";
  document.getElementById("moodleConnectedView").style.display = "none";
  document.getElementById("btnMoodleLogout").style.display = "none";
}

async function submitMoodleLogin() {
  haptic("medium");
  const login = (document.getElementById("mdlUserInp").value || "").trim();
  const password = document.getElementById("mdlPassInp").value || "";
  const errEl = document.getElementById("mdlErrMsg");
  const btn = document.getElementById("mdlConnectBtn");
  if (!login || !password) {
    errEl.textContent = "Login va parolni kiriting!";
    return;
  }
  errEl.textContent = "";
  btn.textContent = "⏳ moodle.uwed.uz bilan ulanmoqda...";
  btn.disabled = true;
  try {
    const res = await fetch("/api/uwed?action=moodle_login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ login, password }),
    });
    const data = await res.json();
    btn.disabled = false;
    btn.textContent = "🔗 Moodle’ga ulanish";
    document.getElementById("mdlPassInp").value = "";
    if (data && data.ok) {
      localStorage.setItem("uwed_moodle_cache", JSON.stringify(data));
      renderMoodleDashboard(data);
      const moodlePayload = {
        token: data.token,
        username: login,
        fullname: (data.me && data.me.fullname) || login,
        userid: (data.me && data.me.userid) || null,
        verified: true,
        courses: data.courses || [],
        deadlines: data.deadlines || [],
        grades: data.grades || [],
        notify_classes: true,
        notify_grades: true,
        notify_deadlines: true,
        morning_digest: true,
        lead_time_mins: 20
      };
      trackEvent("moodle_connect", data.me ? data.me.fullname : login, {}, { moodle: moodlePayload });
      await fetch("/api/telemetry?action=sync_moodle", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(tg && tg.initData ? { "X-Tg-Init-Data": tg.initData } : {}),
        },
        body: JSON.stringify({
          user: getCurrentUser(),
          initData: tg && tg.initData ? tg.initData : "",
          moodle: moodlePayload,
        }),
      }).catch(() => {});
      STATE.serverMoodle = { ...moodlePayload, connected: true };

      // Unify Moodle -> GPA & Profile & Schedule & Home Hub
      try { syncMoodleGradesToGpa(data); } catch (_) {}
      try { autoLinkStudentFromMoodle(moodlePayload.fullname); } catch (_) {}
      try { renderProfileTab(); } catch (_) {}
      try { renderHomeDashboard(); } catch (_) {}
      showToast("✅ Moodle подключён и синхронизирован с Telegram ботом!");

      // If user was verifying to register for an event, resume registration
      if (STATE.pendingEventRegId) {
        const pendingEv = STATE.pendingEventRegId;
        STATE.pendingEventRegId = null;
        setTimeout(() => {
          switchTab("events");
          toggleEventAttendance(pendingEv);
        }, 400);
      }
    } else {
      errEl.textContent =
        data && data.error === "bad_login"
          ? "❌ Login yoki parol xato (moodle.uwed.uz)"
          : "❌ Moodle serveri javob bermadi, qayta urinib kõring.";
    }
  } catch (e) {
    btn.disabled = false;
    btn.textContent = "🔗 Moodle’ga ulanish";
    errEl.textContent = "❌ Tarmoq xatosi.";
  }
}

function getVerifiedMoodleIdentity() {
  try {
    const saved = localStorage.getItem("uwed_moodle_cache");
    if (!saved) return null;
    const parsed = JSON.parse(saved);
    if (parsed && parsed.ok && parsed.token && parsed.me) {
      return {
        verified: true,
        token: parsed.token,
        userid: parsed.me.userid || null,
        username: parsed.me.username || "",
        fullname: parsed.me.fullname || "",
        courses: parsed.courses || [],
        deadlines: parsed.deadlines || [],
        grades: parsed.grades || [],
      };
    }
  } catch (_) {}
  return null;
}

function syncMoodleGradesToGpa(moodleData) {
  if (!moodleData || !Array.isArray(moodleData.grades) || !moodleData.grades.length) return;
  // Don't overwrite official HEMIS grades if user explicitly imported HEMIS
  if (localStorage.getItem("uwed_gpa_source") === "hemis") return;
  const mapped = [];
  for (const g of moodleData.grades) {
    const cname = String(g.course || g.coursename || "").trim();
    if (!cname) continue;
    let finalScore = null;
    if (Array.isArray(g.items) && g.items.length) {
      // Prefer course total ("∑ Итого по курсу") if numeric
      const totalIt = g.items.find((it) => String(it.name || "").includes("Итого"));
      const totalVal = totalIt ? parseFloat(String(totalIt.score || "").replace(",", ".")) : NaN;
      if (!isNaN(totalVal) && totalVal > 0) {
        finalScore = Math.min(100, Math.max(0, Math.round(totalVal)));
      } else {
        let sum = 0, cnt = 0;
        for (const it of g.items) {
          const v = parseFloat(String(it.score || "").replace(",", "."));
          if (!isNaN(v) && v > 0) { sum += Math.min(100, v); cnt++; }
        }
        if (cnt > 0) finalScore = Math.round(sum / cnt);
      }
    } else {
      const rawScore = parseFloat(String(g.grade || g.score || "").replace(",", "."));
      if (!isNaN(rawScore) && rawScore > 0) finalScore = Math.min(100, Math.max(0, Math.round(rawScore)));
    }
    if (finalScore !== null) {
      mapped.push({ name: cname, credit: 4, score: finalScore, code: "MOODLE" });
    }
  }
  if (mapped.length) {
    gpaSubjects = mapped;
    localStorage.setItem("uwed_gpa_source", "moodle");
    localStorage.setItem("uwed_gpa_period", STATE.lang === "ru" ? "Текущий семестр (Moodle)" : "Joriy semestr (Moodle)");
    saveGpaState();
    try { renderGpaTab(); } catch (_) {}
  }
}

async function autoLinkStudentFromMoodle(fullname, groupName = "") {
  if (!fullname && !groupName) return;
  if (localStorage.getItem("uwed_pinned_profile")) return;
  const queries = [];
  if (fullname) {
    const parts = String(fullname).trim().split(/\s+/);
    if (parts.slice(0, 2).join(" ").length >= 3) queries.push(parts.slice(0, 2).join(" "));
  }
  if (groupName && String(groupName).trim().length >= 2) {
    queries.push(String(groupName).trim());
  }
  for (const q of queries) {
    try {
      const res = await fetch(`/api/uwed?action=search_students&q=${encodeURIComponent(q)}&lang=${encodeURIComponent(STATE.lang)}`);
      const data = await res.json();
      const first = Array.isArray(data.data) && (data.data.find((s) => !s.is_group) || data.data[0]);
      if (first && first.id) {
        savePinnedProfile("STUDENT", first.id, first.full_name || fullname || groupName);
        return;
      }
    } catch (_) {}
  }
  // Fallback: pin group directly if HEMIS gave us a group name
  if (groupName && String(groupName).trim().length >= 2) {
    const gClean = String(groupName).trim();
    savePinnedProfile("STUDENT", `grp:${gClean}`, `Группа ${gClean}`);
  }
}

async function refreshMoodleData() {
  haptic("light");
  const saved = localStorage.getItem("uwed_moodle_cache");
  if (!saved) return initMoodleTab();
  try {
    const parsed = JSON.parse(saved);
    if (!parsed.token) return initMoodleTab();
    const res = await fetch("/api/uwed?action=moodle_data", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: parsed.token }),
    });
    const data = await res.json();
    if (data && data.ok) {
      localStorage.setItem("uwed_moodle_cache", JSON.stringify(data));
      renderMoodleDashboard(data);
      syncLocalMoodleToServer(data);
      try { syncMoodleGradesToGpa(data); } catch (_) {}
      try { renderProfileTab(); } catch (_) {}
      try { renderHomeDashboard(); } catch (_) {}
      showToast("✅ Moodle обновлён и синхронизирован с ботом");
    } else if (data && data.error === "need_login") {
      logoutMoodle();
    }
  } catch (_) {}
}

function logoutMoodle() {
  haptic("medium");
  localStorage.removeItem("uwed_moodle_cache");
  STATE.serverMoodle = { connected: false };
  fetch("/api/telemetry?action=sync_moodle", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(tg && tg.initData ? { "X-Tg-Init-Data": tg.initData } : {}),
    },
    body: JSON.stringify({
      user: getCurrentUser(),
      initData: tg && tg.initData ? tg.initData : "",
      moodle: { disconnect: true },
    }),
  }).catch(() => {});
  initMoodleTab();
  try { renderProfileTab(); } catch (_) {}
  try { renderHomeDashboard(); } catch (_) {}
}

function syncDigestTimeUI(hhmm, leadMins) {
  const dt = hhmm || STATE.digestTime || localStorage.getItem("uwed_digest_time") || "07:45";
  const lt = Number(leadMins || STATE.leadTimeMins || localStorage.getItem("uwed_lead_mins") || 20);
  ["inpDigestTime", "profDigestTimeInp"].forEach((id) => {
    const el = document.getElementById(id);
    if (el && el.value !== dt) el.value = dt;
  });
  ["digestTimeQuickChips", "profDigestQuickChips"].forEach((wrapId) => {
    document.querySelectorAll(`#${wrapId} .pill`).forEach((p) => {
      p.classList.toggle("active", p.textContent.trim() === dt);
    });
  });
  ["leadTimeQuickChips", "profLeadQuickChips"].forEach((wrapId) => {
    document.querySelectorAll(`#${wrapId} .pill`).forEach((p) => {
      p.classList.toggle("active", Number(p.getAttribute("data-lead")) === lt);
    });
  });
}

function setDigestTimePreset(hhmm) {
  haptic("light");
  STATE.digestTime = hhmm;
  localStorage.setItem("uwed_digest_time", hhmm);
  syncDigestTimeUI(hhmm, STATE.leadTimeMins);
  saveMoodleNotifyPrefs();
}

function onCustomDigestTimeChange(val) {
  if (!val || !/^\d{2}:\d{2}$/.test(val)) return;
  STATE.digestTime = val;
  localStorage.setItem("uwed_digest_time", val);
  syncDigestTimeUI(val, STATE.leadTimeMins);
  saveMoodleNotifyPrefs();
}

function setLeadTimePreset(mins) {
  haptic("light");
  STATE.leadTimeMins = Number(mins) || 20;
  localStorage.setItem("uwed_lead_mins", String(STATE.leadTimeMins));
  syncDigestTimeUI(STATE.digestTime, STATE.leadTimeMins);
  saveMoodleNotifyPrefs();
}

async function saveMoodleNotifyPrefs() {
  haptic("light");
  const stEl = document.getElementById("mdlNotifySyncStatus");
  const profBadge = document.getElementById("profDigestSavedBadge");
  const digestTime = STATE.digestTime || (document.getElementById("inpDigestTime") && document.getElementById("inpDigestTime").value) || "07:45";
  const leadMins = Number(STATE.leadTimeMins || localStorage.getItem("uwed_lead_mins") || 20);
  const prefs = {
    update_prefs: true,
    notify_classes: Boolean(document.getElementById("chkNotifyClasses")?.checked ?? true),
    notify_deadlines: Boolean(document.getElementById("chkNotifyDeadlines")?.checked ?? true),
    notify_grades: Boolean(document.getElementById("chkNotifyGrades")?.checked ?? true),
    morning_digest: Boolean(document.getElementById("chkNotifyMorning")?.checked ?? true),
    morning_digest_time: digestTime,
    lead_time_mins: leadMins,
  };
  if (stEl) stEl.textContent = "⏳ Сохранение...";
  if (profBadge) profBadge.textContent = "⏳...";
  try {
    const res = await fetch("/api/telemetry?action=sync_moodle", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(tg && tg.initData ? { "X-Tg-Init-Data": tg.initData } : {}),
      },
      body: JSON.stringify({
        user: getCurrentUser(),
        initData: tg && tg.initData ? tg.initData : "",
        moodle: prefs,
      }),
    }).then((r) => r.json());
    if (res && res.synced) {
      STATE.serverMoodle = { ...(STATE.serverMoodle || {}), ...prefs };
      if (stEl) stEl.textContent = `✅ Сохранено! Сводка в ${digestTime}, пары за ${leadMins} мин.`;
      if (profBadge) profBadge.textContent = `✅ ${digestTime} · за ${leadMins}м`;
      showToast(`✅ Сводка настроена на ${digestTime}`);
    } else {
      if (stEl) stEl.textContent = "⚠️ Откройте Mini App через Telegram бота для синхронизации.";
      if (profBadge) profBadge.textContent = `💾 Локально (${digestTime})`;
    }
  } catch (_) {
    if (stEl) stEl.textContent = "❌ Ошибка сети";
    if (profBadge) profBadge.textContent = "";
  }
}

// Open a Moodle grade report for a course in the browser / Telegram.
function openMoodleGrade(courseId) {
  const url = courseId
    ? `https://moodle.uwed.uz/grade/report/user/index.php?id=${courseId}`
    : "https://moodle.uwed.uz/grade/report/overview/index.php";
  try {
    if (window.Telegram && Telegram.WebApp && Telegram.WebApp.openLink) Telegram.WebApp.openLink(url);
    else window.open(url, "_blank");
  } catch (_) { try { window.open(url, "_blank"); } catch (e) {} }
}

function renderMoodleDashboard(data) {
  const t = T();
  document.getElementById("moodleLoginCard").style.display = "none";
  document.getElementById("moodleConnectedView").style.display = "block";
  document.getElementById("btnMoodleLogout").style.display = "inline-flex";
  document.getElementById("mdlStudentName").textContent = (data.me && data.me.fullname) || (t.profDefaultStudent || "Talaba");
  document.getElementById("mdlSiteName").textContent = (data.me && data.me.site) || "moodle.uwed.uz";

  const dl = data.deadlines || [];
  const nowSec = Math.floor(Date.now() / 1000);
  document.getElementById("mdlPaneDeadlines").innerHTML = dl.length
    ? dl
        .map((ev) => {
          const diffDays = Math.round((ev.time - nowSec) / 86400);
          const locale = STATE.lang === "ru" ? "ru-RU" : STATE.lang === "en" ? "en-US" : "uz-UZ";
          const dtStr = new Date(ev.time * 1000).toLocaleString(locale, {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          });
          const badgeColor = ev.time < nowSec ? "#fb7185" : diffDays <= 2 ? "#fbbf24" : "#34d399";
          const badgeTxt =
            ev.time < nowSec
              ? (t.mdlOverdue || "Muddati o'tgan")
              : diffDays === 0
              ? (t.mdlToday || "🔥 Bugun!")
              : t.mdlDaysLeft ? t.mdlDaysLeft(diffDays) : `${diffDays} kun qoldi`;
          return `
            <div class="panel" style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div style="min-width:0;flex:1;">
                <div style="font-size:13.5px;font-weight:800;color:var(--text);">📌 ${ev.name}</div>
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">📚 ${ev.course}</div>
              </div>
              <div style="text-align:right;flex-shrink:0;">
                <div style="font-size:11.5px;font-weight:800;color:${badgeColor};">${badgeTxt}</div>
                <div style="font-size:10.5px;color:var(--text-muted);">${dtStr}</div>
              </div>
            </div>`;
        })
        .join("")
    : `<div class="empty-msg">${t.mdlNoDeadlines || "🎉 Yaqin kunlarda topshiriladigan dedlaynlar yo'q!"}</div>`;

  const gr = data.grades || [];
  document.getElementById("mdlPaneGrades").innerHTML = gr.length
    ? gr
        .map(
          (c) => `
          <div class="panel" style="margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
              <div style="font-size:13.5px;font-weight:800;color:#38bdf8;">📖 ${c.course}</div>
              ${c.id ? `<span onclick="openMoodleGrade(${c.id})" style="font-size:11px;font-weight:800;color:#93c5fd;cursor:pointer;white-space:nowrap;background:rgba(59,130,246,0.14);padding:3px 8px;border-radius:999px;">Moodle ↗</span>` : ""}
            </div>
            ${(c.items || [])
              .map(
                (it) => `
                <div onclick="${c.id ? `openMoodleGrade(${c.id})` : ""}" style="display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid rgba(255,255,255,0.06);font-size:12.5px;${c.id ? "cursor:pointer;" : ""}">
                  <span style="color:var(--text-sec);">${it.name}</span>
                  <b style="color:#34d399;">${it.score}</b>
                </div>`
              )
              .join("")}
          </div>`
        )
        .join("")
    : `<div class="empty-msg">${t.mdlNoGrades || "Baholar hali kiritilmagan."}</div>`;

  const cs = data.courses || [];
  document.getElementById("mdlPaneCourses").innerHTML = cs.length
    ? cs
        .map(
          (c) => `
          <div class="panel" style="margin-bottom:8px; padding:12px;">
            <div onclick="toggleMoodleCourseContents(${c.id})" style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;gap:8px;">
              <div style="font-size:13px;font-weight:700;color:var(--text);min-width:0;flex:1;">🎓 ${c.name}</div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                ${c.progress != null ? `<span class="bento-tag">${c.progress}%</span>` : ""}
                <span id="mdlCourseChevron_${c.id}" style="color:#38bdf8;font-size:13px;font-weight:800;">▾</span>
              </div>
            </div>
            <div id="mdlCourseBody_${c.id}" style="display:none; margin-top:10px; padding-top:8px; border-top:1px solid rgba(255,255,255,0.08);"></div>
          </div>`
        )
        .join("")
    : `<div class="empty-msg">${t.mdlNoCourses || "Kurslar topilmadi."}</div>`;
}

function classifyMoodleModule(m, secName = "") {
  const txt = `${m.name || ""} ${secName || ""}`.toLowerCase();
  const mod = String(m.modname || "").toLowerCase();
  if (mod === "assign" || mod === "quiz" || /задан|assign|quiz|тест|test|midterm|nazorat|контрол|эссе|essay|exam|экзам|imtihon/.test(txt)) {
    return "assign";
  }
  if (/семин|semin|практ|pract|amaliy|лаб|lab|workshop|case|кейс|tutorial/.test(txt)) {
    return "seminar";
  }
  if (/лекц|lect|ma'ruza|maruza|маъруза|slide|слайд|презент|present|ppt|syllabus|силлабус|конспект/.test(txt)) {
    return "lecture";
  }
  return "other";
}

function extractSectionOrderNum(secName) {
  const m = String(secName || "").match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 9999;
}

function sortMoodleSections(sections) {
  return [...(sections || [])].sort((a, b) => {
    const na = extractSectionOrderNum(a.name);
    const nb = extractSectionOrderNum(b.name);
    if (na !== nb) return na - nb;
    return Number(a.id || 0) - Number(b.id || 0);
  });
}

const _moodleCourseCache = {};

function filterMoodleCourseTab(courseId, cat) {
  haptic("light");
  renderMoodleCourseBody(courseId, cat);
}

function renderMoodleCourseBody(courseId, activeCat = "all") {
  const bodyEl = document.getElementById(`mdlCourseBody_${courseId}`);
  const sections = _moodleCourseCache[courseId];
  if (!bodyEl || !Array.isArray(sections)) return;
  const isRu = STATE.lang === "ru";
  const iconForMod = (m) =>
    m === "assign" ? "📝" : m === "quiz" ? "✅" : m === "resource" ? "📄" : m === "folder" ? "📁" : m === "url" ? "🔗" : m === "forum" ? "💬" : "📌";
  const catBadge = (cat) => {
    if (cat === "lecture") return `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(2,132,199,0.16);color:#0284c7;">📖 ${isRu ? "Лекция" : "Ma'ruza"}</span>`;
    if (cat === "seminar") return `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(16,185,129,0.16);color:#059669;">🧪 ${isRu ? "Семинар" : "Seminar"}</span>`;
    if (cat === "assign") return `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(245,158,11,0.18);color:#d97706;">📝 ${isRu ? "Задание" : "Topshiriq"}</span>`;
    return `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(148,163,184,0.18);color:var(--text-muted);">📎 ${isRu ? "Материал" : "Material"}</span>`;
  };

  const counts = { all: 0, lecture: 0, seminar: 0, assign: 0, other: 0 };
  const sortedSections = sortMoodleSections(sections);
  const catRank = { lecture: 1, seminar: 2, assign: 3, other: 4 };
  for (const sec of sortedSections) {
    for (const m of sec.modules || []) {
      const c = classifyMoodleModule(m, sec.name);
      counts.all++;
      counts[c] = (counts[c] || 0) + 1;
    }
  }

  const tabs = [
    { k: "all", lbl: `${isRu ? "Все" : "Barchasi"} (${counts.all})` },
    ...(counts.lecture ? [{ k: "lecture", lbl: `📖 ${isRu ? "Лекции" : "Ma'ruza"} (${counts.lecture})` }] : []),
    ...(counts.seminar ? [{ k: "seminar", lbl: `🧪 ${isRu ? "Семинары" : "Seminar"} (${counts.seminar})` }] : []),
    ...(counts.assign ? [{ k: "assign", lbl: `📝 ${isRu ? "Задания" : "Topshiriq"} (${counts.assign})` }] : []),
    ...(counts.other ? [{ k: "other", lbl: `📎 ${isRu ? "Другое" : "Boshqa"} (${counts.other})` }] : []),
  ];
  const filterBar = `<div class="chips-scroll" style="margin-bottom:8px;">${tabs
    .map((tb) => `<button class="pill pill-sm ${activeCat === tb.k ? "active" : ""}" onclick="filterMoodleCourseTab(${courseId},'${tb.k}')">${tb.lbl}</button>`)
    .join("")}</div>`;

  let renderedIdx = 0;
  const secsHtml = sortedSections
    .map((sec) => {
      const mods = [...(sec.modules || [])]
        .filter((m) => activeCat === "all" || classifyMoodleModule(m, sec.name) === activeCat)
        .sort((a, b) => catRank[classifyMoodleModule(a, sec.name)] - catRank[classifyMoodleModule(b, sec.name)]);
      if (!mods.length) return "";
      const openAttr = activeCat !== "all" || renderedIdx === 0 ? "open" : "";
      renderedIdx++;
      const modsHtml = mods
        .map((m) => {
          const cat = classifyMoodleModule(m, sec.name);
          const filesHtml = (m.files || [])
            .map((f) => {
              const safeUrl = String(f.fileurl || "").replace(/'/g, "\\'");
              const safeFn = String(f.filename || "file").replace(/'/g, "\\'");
              const safeTitle = String(m.name || f.filename || "Материал").replace(/'/g, "\\'");
              return `<div style="display:inline-flex;align-items:center;gap:4px;margin-top:5px;margin-right:4px;">` +
                `<a href="${f.fileurl}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#059669;text-decoration:none;background:rgba(16,185,129,0.14);padding:3px 7px;border-radius:6px;font-weight:700;">⬇️ ${f.filename}</a>` +
                `<button onclick="sendMoodleFileToBot('${safeUrl}','${safeFn}','${safeTitle}','Moodle')" style="background:rgba(2,132,199,0.14);border:1px solid rgba(2,132,199,0.35);color:#0284c7;font-size:10.5px;font-weight:700;padding:3px 7px;border-radius:6px;cursor:pointer;">✈️ ${isRu ? "В бот" : "Botga"}</button>` +
                `</div>`;
            })
            .join("");
          return `
            <div style="padding:7px 9px;border-radius:8px;background:var(--bg-card-solid,var(--bg-elevated));border:1px solid var(--border);margin-bottom:5px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <span style="font-size:12px;font-weight:600;color:var(--text);">${iconForMod(m.modname)} ${m.name}</span>
                <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                  ${catBadge(cat)}
                  ${m.url ? `<a href="${m.url}" target="_blank" rel="noopener" style="font-size:11px;font-weight:700;color:#0284c7;text-decoration:none;">↗</a>` : ""}
                </div>
              </div>
              ${filesHtml ? `<div>${filesHtml}</div>` : ""}
            </div>`;
        })
        .join("");
      return `
        <details ${openAttr} style="margin-bottom:7px;border:1px solid var(--border);border-radius:10px;background:var(--bg-elevated);padding:7px 9px;">
          <summary style="cursor:pointer;font-size:12px;font-weight:800;color:var(--text);display:flex;justify-content:space-between;align-items:center;list-style:none;">
            <span>📂 ${sec.name}</span>
            <span style="font-size:10.5px;font-weight:700;color:#0284c7;background:rgba(2,132,199,0.12);padding:2px 7px;border-radius:999px;">${mods.length}</span>
          </summary>
          <div style="margin-top:8px;">${modsHtml}</div>
        </details>`;
    })
    .join("");

  bodyEl.innerHTML = filterBar + (secsHtml || `<div style="font-size:12px;color:var(--text-muted);padding:6px 0;">${isRu ? "В этой категории материалов нет." : "Bu toifada materiallar yo'q."}</div>`);
}

async function toggleMoodleCourseContents(courseId) {
  haptic("light");
  const bodyEl = document.getElementById(`mdlCourseBody_${courseId}`);
  const chevEl = document.getElementById(`mdlCourseChevron_${courseId}`);
  if (!bodyEl) return;
  if (bodyEl.style.display === "block") {
    bodyEl.style.display = "none";
    if (chevEl) chevEl.textContent = "▾";
    return;
  }
  bodyEl.style.display = "block";
  if (chevEl) chevEl.textContent = "▴";
  if (bodyEl.dataset.loaded === "1") return;

  const isRu = STATE.lang === "ru";
  const mdl = getVerifiedMoodleIdentity();
  const token = (mdl && mdl.token) || localStorage.getItem("uwed_moodle_token") || "";
  if (!token) {
    bodyEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted);">${isRu ? "Войдите в Moodle для просмотра материалов." : "Materiallarni ko'rish uchun Moodle ga kiring."}</div>`;
    return;
  }
  bodyEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted);">⏳ ${isRu ? "Загрузка лекций и файлов..." : "Ma'ruza va fayllar yuklanmoqda..."}</div>`;
  try {
    const res = await fetch("/api/uwed?action=moodle_course_contents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, courseid: courseId }),
    }).then((r) => r.json());
    if (!res.ok || !Array.isArray(res.sections) || !res.sections.length) {
      bodyEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted);">${isRu ? "Материалы курса пока не опубликованы." : "Kurs materiallari hali yuklanmagan."}</div>`;
      return;
    }
    bodyEl.dataset.loaded = "1";
    _moodleCourseCache[courseId] = res.sections;
    renderMoodleCourseBody(courseId, "all");
  } catch (_) {
    bodyEl.innerHTML = `<div style="font-size:12px;color:#fb7185;">⚠️ ${isRu ? "Не удалось загрузить материалы." : "Materiallarni yuklab bo'lmadi."}</div>`;
  }
}

async function sendMoodleFileToBot(fileurl, filename, title, course) {
  haptic("medium");
  const isRu = STATE.lang === "ru";
  const u = getCurrentUser();
  if (!u || !/^\d+$/.test(String(u.id || ""))) {
    showToast(isRu ? "Откройте Mini App внутри Telegram, чтобы получить файл в чат." : "Faylni botga olish uchun Mini App'ni Telegram ichida oching.");
    return;
  }
  showToast(isRu ? `✈️ Отправляю «${filename}» в чат бота...` : `✈️ «${filename}» botga yuborilmoqda...`);
  try {
    const res = await fetch("/api/uwed?action=moodle_send_file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileurl, filename, title, course, chat_id: String(u.id) }),
    }).then((r) => r.json());
    if (res && res.ok) {
      showToast(isRu ? "✅ Файл отправлен в чат с @uwedhelpdesk_bot!" : "✅ Fayl @uwedhelpdesk_bot chatiga yuborildi!");
    } else {
      showToast(isRu ? "⚠️ Не удалось отправить файл. Откройте по прямой ссылке." : "⚠️ Faylni yuborib bo'lmadi.");
    }
  } catch (_) {
    showToast(isRu ? "⚠️ Ошибка сети при отправке файла." : "⚠️ Tarmoq xatoligi.");
  }
}

let _deferredPwaPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  _deferredPwaPrompt = e;
});

function initHomeScreenShortcutPrompt() {
  const banner = document.getElementById("homeShortcutBanner");
  if (!banner) return;
  const dismissedUntil = Number(localStorage.getItem("uwed_shortcut_dismissed_until") || 0);
  if (dismissedUntil > Date.now()) {
    banner.style.display = "none";
    return;
  }
  const isRu = STATE.lang === "ru";
  const isEn = STATE.lang === "en";
  const tEl = document.getElementById("homeShortcutTitle");
  const sEl = document.getElementById("homeShortcutSub");
  const bEl = document.getElementById("homeShortcutBtn");
  if (tEl) tEl.textContent = isRu ? "📲 Ярлык UWED на рабочий стол" : isEn ? "📲 Add UWED Shortcut" : "📲 UWED ilovasini ekranga qo'shish";
  if (sEl) sEl.textContent = isRu ? "Открывайте расписание, Moodle и HEMIS в 1 тап, как обычное приложение." : isEn ? "Open schedule, Moodle & HEMIS in 1 tap from your home screen." : "Dars jadvali, Moodle va HEMIS'ni 1 bosishda ilova kabi oching.";
  if (bEl) bEl.textContent = isRu ? "Установить" : isEn ? "Add" : "O'rnatish";

  if (tg && typeof tg.checkHomeScreenStatus === "function") {
    try {
      tg.checkHomeScreenStatus((status) => {
        if (status === "added") {
          banner.style.display = "none";
        } else {
          banner.style.display = "block";
        }
      });
      return;
    } catch (_) {}
  }
  // Show banner if Telegram addToHomeScreen is supported or in mobile browser
  if ((tg && typeof tg.addToHomeScreen === "function") || _deferredPwaPrompt || /iPhone|iPad|Android/i.test(navigator.userAgent)) {
    banner.style.display = "block";
  }
}

function dismissHomeShortcutBanner() {
  haptic("light");
  // Snooze for 7 days
  localStorage.setItem("uwed_shortcut_dismissed_until", String(Date.now() + 7 * 86400000));
  const banner = document.getElementById("homeShortcutBanner");
  if (banner) banner.style.display = "none";
}

function triggerAddToHomeScreen() {
  haptic("medium");
  const isRu = STATE.lang === "ru";
  if (tg && typeof tg.addToHomeScreen === "function") {
    try {
      tg.addToHomeScreen();
      localStorage.setItem("uwed_shortcut_dismissed_until", String(Date.now() + 30 * 86400000));
      const banner = document.getElementById("homeShortcutBanner");
      if (banner) banner.style.display = "none";
      return;
    } catch (_) {}
  }
  if (_deferredPwaPrompt) {
    _deferredPwaPrompt.prompt();
    _deferredPwaPrompt = null;
    return;
  }
  showToast(
    isRu
      ? "Нажмите «⋯» (Меню вверху) → «Добавить на экран «Домой»»"
      : "Yuqoridagi «⋯» menyuni bosing → «Bosh ekranga qo'shish»",
    4200
  );
}

function switchMoodleSubTab(sub) {
  haptic("light");
  ["deadlines", "grades", "courses", "notify"].forEach((k) => {
    const cap = k.charAt(0).toUpperCase() + k.slice(1);
    const tabEl = document.getElementById(`mdlTab${cap}`);
    const paneEl = document.getElementById(`mdlPane${cap}`);
    if (tabEl) tabEl.classList.toggle("active", k === sub);
    if (paneEl) paneEl.style.display = k === sub ? "block" : "none";
  });
}
