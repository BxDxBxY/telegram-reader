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
    } catch (e) {
      console.warn("saved Moodle data:", e);
    }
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
  btn.textContent = inLang("⏳ Подключаемся к moodle.uwed.uz…", "⏳ moodle.uwed.uz bilan ulanmoqda…", "⏳ Connecting to moodle.uwed.uz…");
  btn.disabled = true;
  try {
    const data = await api("/api/uwed?action=moodle_login", { body: { login, password } });
    btn.disabled = false;
    btn.textContent = inLang("🔗 Подключить Moodle", "🔗 Moodlega ulaniş", "🔗 Connect Moodle");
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
      const synced = hasTelegramIdentity() ? await apiQuiet("/api/telemetry?action=sync_moodle", { moodle: moodlePayload }) : null;
      STATE.serverMoodle = { ...moodlePayload, connected: Boolean(synced && synced.synced) };

      // Unify Moodle -> GPA & Profile & Schedule & Home Hub
      safely("syncMoodleGradesToGpa", () => syncMoodleGradesToGpa(data));
      safely("autoLinkStudentFromMoodle", () => autoLinkStudentFromMoodle(moodlePayload.fullname));
      safely("renderProfileTab", renderProfileTab);
      safely("renderHomeDashboard", renderHomeDashboard);
      showToast(inLang("✅ Moodle подключён, бот будет напоминать о дедлайнах", "✅ Moodle ulandi, bot dedlaynlarni eslatadi", "✅ Moodle connected. The bot will remind you of deadlines"));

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
          ? inLang("❌ Неверный логин или пароль (moodle.uwed.uz)", "❌ Login yoki parol xato (moodle.uwed.uz)", "❌ Wrong login or password (moodle.uwed.uz)")
          : inLang("❌ Moodle не ответил. Попробуйте ещё раз.", "❌ Moodle serveri javob bermadi, qayta urinib kõring.", "❌ Moodle did not answer. Try again.");
    }
  } catch (e) {
    btn.disabled = false;
    btn.textContent = inLang("🔗 Подключить Moodle", "🔗 Moodlega ulaniş", "🔗 Connect Moodle");
    errEl.textContent = inLang("❌ Нет связи с сервером.", "❌ Server bilan aloqa yõq.", "❌ No connection to the server.");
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
  } catch (e) {
    console.warn("Moodle identity:", e);
  }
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
    localStorage.setItem("uwed_gpa_period", inLang("Текущий семестр (Moodle)", "Joriy semestr (Moodle)", "Current semester (Moodle)"));
    saveGpaState();
    safely("renderGpaTab", renderGpaTab);
  }
}

/** The students whose surname and first name are exactly these, in either order. */
function studentsNamed(list, fullname) {
  const key = (n) => normSearchStr(n).split(" ").filter(Boolean).slice(0, 2).sort().join(" ");
  const wanted = key(fullname);
  return wanted.includes(" ") ? (list || []).filter((s) => s && s.id && !s.is_group && key(s.full_name) === wanted) : [];
}

/**
 * Pin the student's own timetable after a Moodle or HEMIS sign-in. A namesake's
 * timetable is worse than none, so an ambiguous name is left to the student.
 */
async function autoLinkStudentFromMoodle(fullname, groupName = "") {
  if (localStorage.getItem("uwed_pinned_profile")) return;
  const name = String(fullname || "").trim().split(/\s+/).slice(0, 2).join(" ");
  const group = String(groupName || "").trim();
  let same = [];
  if (name.length >= 3) {
    try {
      const data = await api(`/api/uwed?action=search_students&q=${encodeURIComponent(name)}&lang=${encodeURIComponent(STATE.lang)}`);
      same = studentsNamed(data.data, fullname);
    } catch (e) {
      console.warn("student search:", e);
    }
  }
  if (localStorage.getItem("uwed_pinned_profile")) return; // chosen by hand meanwhile
  if (same.length === 1) savePinnedProfile("STUDENT", same[0].id, same[0].full_name);
  else if (group.length >= 2) savePinnedProfile("STUDENT", `grp:${group}`, inLang(`Группа ${group}`, `Guruh ${group}`, `Group ${group}`));
  else if (same.length > 1) {
    showToast(inLang("Нашлось несколько студентов с таким именем. Выберите себя на вкладке «Студенты».", "Bunday ismli bir neça talaba topildi. «Talabalar» bõlimida õzingizni tanlang.", "Several students have this name. Choose yourself on the Students tab."));
  }
}

async function refreshMoodleData() {
  haptic("light");
  const saved = localStorage.getItem("uwed_moodle_cache");
  if (!saved) return initMoodleTab();
  try {
    const parsed = JSON.parse(saved);
    if (!parsed.token) return initMoodleTab();
    const data = await api("/api/uwed?action=moodle_data", { body: { token: parsed.token } });
    if (data && data.ok) {
      localStorage.setItem("uwed_moodle_cache", JSON.stringify(data));
      renderMoodleDashboard(data);
      syncLocalMoodleToServer(data);
      safely("syncMoodleGradesToGpa", () => syncMoodleGradesToGpa(data));
      safely("renderProfileTab", renderProfileTab);
      safely("renderHomeDashboard", renderHomeDashboard);
      showToast(inLang("✅ Moodle обновлён", "✅ Moodle yangilandi", "✅ Moodle updated"));
    } else if (data && data.error === "need_login") {
      logoutMoodle();
    }
  } catch (e) {
    showToast(`⚠️ ${apiErrorText(e)}`);
  }
}

function logoutMoodle() {
  haptic("medium");
  localStorage.removeItem("uwed_moodle_cache");
  STATE.serverMoodle = { connected: false };
  if (hasTelegramIdentity()) apiQuiet("/api/telemetry?action=sync_moodle", { moodle: { disconnect: true } });
  initMoodleTab();
  safely("renderProfileTab", renderProfileTab);
  safely("renderHomeDashboard", renderHomeDashboard);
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
  if (stEl) stEl.textContent = inLang("⏳ Сохраняем…", "⏳ Saqlanmoqda…", "⏳ Saving…");
  if (profBadge) profBadge.textContent = "⏳...";
  try {
    const res = await api("/api/telemetry?action=sync_moodle", { body: {
      moodle: prefs,
    } });
    if (res && res.synced) {
      STATE.serverMoodle = { ...(STATE.serverMoodle || {}), ...prefs };
      if (stEl) stEl.textContent = inLang(`✅ Сохранено. Сводка в ${digestTime}, о паре — за ${leadMins} мин.`, `✅ Saqlandi. Kunlik xulosa ${digestTime} da, dars haqida ${leadMins} daqiqa oldin.`, `✅ Saved. Daily summary at ${digestTime}, class reminders ${leadMins} min before.`);
      if (profBadge) profBadge.textContent = inLang(`✅ ${digestTime} · за ${leadMins} мин`, `✅ ${digestTime} · ${leadMins} daq. oldin`, `✅ ${digestTime} · ${leadMins} min before`);
      showToast(inLang(`✅ Сводка будет приходить в ${digestTime}`, `✅ Kunlik xulosa ${digestTime} da keladi`, `✅ Daily summary set for ${digestTime}`));
    } else {
      if (stEl) stEl.textContent = inLang("⚠️ Откройте Mini App из бота, чтобы сохранить настройки.", "⚠️ Sozlamalarni saqlaş uçun Mini Appni bot orqali oçing.", "⚠️ Open the Mini App from the bot to save the settings.");
      if (profBadge) profBadge.textContent = inLang(`💾 На этом устройстве (${digestTime})`, `💾 Şu qurilmada (${digestTime})`, `💾 On this device (${digestTime})`);
    }
  } catch (_) {
    if (stEl) stEl.textContent = inLang("❌ Нет связи с сервером", "❌ Server bilan aloqa yõq", "❌ No connection to the server");
    if (profBadge) profBadge.textContent = "";
  }
}

// Open a Moodle grade report for a course in the browser / Telegram.
function openMoodleGrade(courseId) {
  const url = courseId
    ? `https://moodle.uwed.uz/grade/report/user/index.php?id=${courseId}`
    : "https://moodle.uwed.uz/grade/report/overview/index.php";
  openTgPostLink(url);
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
                <div style="font-size:13.5px;font-weight:800;color:var(--text);">📌 ${esc(ev.name)}</div>
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">📚 ${esc(ev.course)}</div>
              </div>
              <div style="text-align:right;flex-shrink:0;">
                <div style="font-size:11.5px;font-weight:800;color:${badgeColor};">${esc(badgeTxt)}</div>
                <div style="font-size:10.5px;color:var(--text-muted);">${esc(dtStr)}</div>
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
              <div style="font-size:13.5px;font-weight:800;color:#38bdf8;">📖 ${esc(c.course)}</div>
              ${c.id ? `<span onclick="openMoodleGrade(${Number(c.id)})" style="font-size:11px;font-weight:800;color:#93c5fd;cursor:pointer;white-space:nowrap;background:rgba(59,130,246,0.14);padding:3px 8px;border-radius:999px;">Moodle ↗</span>` : ""}
            </div>
            ${(c.items || [])
              .map(
                (it) => `
                <div onclick="${c.id ? `openMoodleGrade(${Number(c.id)})` : ""}" style="display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid rgba(255,255,255,0.06);font-size:12.5px;${c.id ? "cursor:pointer;" : ""}">
                  <span style="color:var(--text-sec);">${esc(it.name)}</span>
                  <b style="color:#34d399;">${esc(it.score)}</b>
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
            <div onclick="toggleMoodleCourseContents(${Number(c.id)})" style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;gap:8px;">
              <div style="font-size:13px;font-weight:700;color:var(--text);min-width:0;flex:1;">🎓 ${esc(c.name)}</div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                ${c.progress != null ? `<span class="bento-tag">${esc(c.progress)}%</span>` : ""}
                <span id="mdlCourseChevron_${esc(c.id)}" style="color:#38bdf8;font-size:13px;font-weight:800;">▾</span>
              </div>
            </div>
            <div id="mdlCourseBody_${esc(c.id)}" style="display:none; margin-top:10px; padding-top:8px; border-top:1px solid rgba(255,255,255,0.08);"></div>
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
  const iconForMod = (m) =>
    m === "assign" ? "📝" : m === "quiz" ? "✅" : m === "resource" ? "📄" : m === "folder" ? "📁" : m === "url" ? "🔗" : m === "forum" ? "💬" : "📌";
  const catBadge = (cat) => {
    if (cat === "lecture") return `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(2,132,199,0.16);color:#0284c7;">📖 ${inLang("Лекция", "Ma'ruza", "Lecture")}</span>`;
    if (cat === "seminar") return `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(16,185,129,0.16);color:#059669;">🧪 ${inLang("Семинар", "Seminar", "Seminar")}</span>`;
    if (cat === "assign") return `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(245,158,11,0.18);color:#d97706;">📝 ${inLang("Задание", "Topşiriq", "Assignment")}</span>`;
    return `<span style="font-size:10px;font-weight:800;padding:2px 6px;border-radius:5px;background:rgba(148,163,184,0.18);color:var(--text-muted);">📎 ${inLang("Материал", "Material", "Material")}</span>`;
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
    { k: "all", lbl: `${inLang("Все", "Barçasi", "All")} (${counts.all})` },
    ...(counts.lecture ? [{ k: "lecture", lbl: `📖 ${inLang("Лекции", "Ma'ruza", "Lectures")} (${counts.lecture})` }] : []),
    ...(counts.seminar ? [{ k: "seminar", lbl: `🧪 ${inLang("Семинары", "Seminar", "Seminars")} (${counts.seminar})` }] : []),
    ...(counts.assign ? [{ k: "assign", lbl: `📝 ${inLang("Задания", "Topşiriq", "Assignments")} (${counts.assign})` }] : []),
    ...(counts.other ? [{ k: "other", lbl: `📎 ${inLang("Другое", "Boşqa", "Other")} (${counts.other})` }] : []),
  ];
  const filterBar = `<div class="chips-scroll" style="margin-bottom:8px;">${tabs
    .map((tb) => `<button class="pill pill-sm ${activeCat === tb.k ? "active" : ""}" onclick="filterMoodleCourseTab(${Number(courseId)},'${tb.k}')">${esc(tb.lbl)}</button>`)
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
              const safeUrl = String(f.fileurl || "");
              const safeFn = String(f.filename || "file");
              const safeTitle = String(m.name || f.filename || inLang("Материал", "Material", "Material"));
              return `<div style="display:inline-flex;align-items:center;gap:4px;margin-top:5px;margin-right:4px;">` +
                `<a href="${safeHref(f.fileurl)}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#059669;text-decoration:none;background:rgba(16,185,129,0.14);padding:3px 7px;border-radius:6px;font-weight:700;">⬇️ ${esc(f.filename)}</a>` +
                `<button onclick="sendMoodleFileToBot(${jsArg(safeUrl)},${jsArg(safeFn)},${jsArg(safeTitle)},'Moodle')" style="background:rgba(2,132,199,0.14);border:1px solid rgba(2,132,199,0.35);color:#0284c7;font-size:10.5px;font-weight:700;padding:3px 7px;border-radius:6px;cursor:pointer;">✈️ ${inLang("В бот", "Botga", "To bot")}</button>` +
                `</div>`;
            })
            .join("");
          return `
            <div style="padding:7px 9px;border-radius:8px;background:var(--bg-card-solid,var(--bg-elevated));border:1px solid var(--border);margin-bottom:5px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <span style="font-size:12px;font-weight:600;color:var(--text);">${iconForMod(m.modname)} ${esc(m.name)}</span>
                <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                  ${catBadge(cat)}
                  ${m.url ? `<a href="${safeHref(m.url)}" target="_blank" rel="noopener" style="font-size:11px;font-weight:700;color:#0284c7;text-decoration:none;">↗</a>` : ""}
                </div>
              </div>
              ${filesHtml ? `<div>${filesHtml}</div>` : ""}
            </div>`;
        })
        .join("");
      return `
        <details ${openAttr} style="margin-bottom:7px;border:1px solid var(--border);border-radius:10px;background:var(--bg-elevated);padding:7px 9px;">
          <summary style="cursor:pointer;font-size:12px;font-weight:800;color:var(--text);display:flex;justify-content:space-between;align-items:center;list-style:none;">
            <span>📂 ${esc(sec.name)}</span>
            <span style="font-size:10.5px;font-weight:700;color:#0284c7;background:rgba(2,132,199,0.12);padding:2px 7px;border-radius:999px;">${mods.length}</span>
          </summary>
          <div style="margin-top:8px;">${modsHtml}</div>
        </details>`;
    })
    .join("");

  bodyEl.innerHTML = filterBar + (secsHtml || `<div style="font-size:12px;color:var(--text-muted);padding:6px 0;">${inLang("В этой категории материалов нет.", "Bu toifada materiallar yõq.", "No materials in this category.")}</div>`);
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

  const mdl = getVerifiedMoodleIdentity();
  const token = (mdl && mdl.token) || localStorage.getItem("uwed_moodle_token") || "";
  if (!token) {
    bodyEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted);">${inLang("Войдите в Moodle для просмотра материалов.", "Materiallarni kõriş uçun Moodle ga kiring.", "Sign in to Moodle to see the materials.")}</div>`;
    return;
  }
  bodyEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted);">⏳ ${inLang("Загрузка лекций и файлов...", "Ma'ruza va fayllar yuklanmoqda...", "Loading lectures and files...")}</div>`;
  try {
    const res = await api("/api/uwed?action=moodle_course_contents", { body: { token, courseid: courseId } });
    if (!res.ok || !Array.isArray(res.sections) || !res.sections.length) {
      bodyEl.innerHTML = `<div style="font-size:12px;color:var(--text-muted);">${inLang("Материалы курса пока не опубликованы.", "Kurs materiallari hali yuklanmagan.", "Course materials are not published yet.")}</div>`;
      return;
    }
    bodyEl.dataset.loaded = "1";
    _moodleCourseCache[courseId] = res.sections;
    renderMoodleCourseBody(courseId, "all");
  } catch (_) {
    bodyEl.innerHTML = `<div style="font-size:12px;color:#fb7185;">⚠️ ${inLang("Не удалось загрузить материалы.", "Materiallarni yuklab bõlmadi.", "Could not load the materials.")}</div>`;
  }
}

async function sendMoodleFileToBot(fileurl, filename, title, course) {
  haptic("medium");
  const u = getCurrentUser();
  if (!u || !/^\d+$/.test(String(u.id || ""))) {
    showToast(inLang("Откройте Mini App внутри Telegram, чтобы получить файл в чат.", "Faylni botga oliş uçun Mini App'ni Telegram içida oçing.", "Open the Mini App inside Telegram to get the file in the chat."));
    return;
  }
  showToast(inLang(`✈️ Отправляю «${filename}» в чат бота...`, `✈️ «${filename}» botga yuborilmoqda...`, `✈️ Sending “${filename}” to the bot chat...`));
  try {
    const res = await api("/api/uwed?action=moodle_send_file", { body: { fileurl, filename, title, course, chat_id: String(u.id) } });
    if (res && res.ok) {
      showToast(inLang("✅ Файл отправлен в чат с @uwedhelpdesk_bot!", "✅ Fayl @uwedhelpdesk_bot çatiga yuborildi!", "✅ File sent to the @uwedhelpdesk_bot chat!"));
    } else {
      showToast(inLang("⚠️ Не удалось отправить файл. Откройте по прямой ссылке.", "⚠️ Faylni yuborib bõlmadi.", "⚠️ Could not send the file. Use the direct link."));
    }
  } catch (_) {
    showToast(inLang("⚠️ Ошибка сети при отправке файла.", "⚠️ Tarmoqda xatolik.", "⚠️ Network error while sending the file."));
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
  if (tEl) tEl.textContent = isRu ? "📲 Ярлык UWED на рабочий стол" : isEn ? "📲 Add UWED Shortcut" : "📲 UWED ilovasini ekranga qõşiş";
  if (sEl) sEl.textContent = isRu ? "Открывайте расписание, Moodle и HEMIS в 1 тап, как обычное приложение." : isEn ? "Open schedule, Moodle & HEMIS in 1 tap from your home screen." : "Dars jadvali, Moodle va HEMISni 1 bosişda ilova kabi oçing.";
  if (bEl) bEl.textContent = isRu ? "Установить" : isEn ? "Add" : "Õrnatiş";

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
    } catch (e) {
      console.warn("home screen status:", e);
    }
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
  if (tg && typeof tg.addToHomeScreen === "function") {
    try {
      tg.addToHomeScreen();
      localStorage.setItem("uwed_shortcut_dismissed_until", String(Date.now() + 30 * 86400000));
      const banner = document.getElementById("homeShortcutBanner");
      if (banner) banner.style.display = "none";
      return;
    } catch (e) {
      console.warn("home screen shortcut:", e);
    }
  }
  if (_deferredPwaPrompt) {
    _deferredPwaPrompt.prompt();
    _deferredPwaPrompt = null;
    return;
  }
  showToast(
    inLang(
      "Нажмите «⋯» вверху → «Добавить на экран „Домой“»",
      "Yuqoridagi «⋯» menyuni bosing → «Boş ekranga qõşiş»",
      "Tap “⋯” at the top → “Add to Home Screen”"
    ),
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
