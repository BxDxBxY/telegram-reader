/* ─── PERSONAL USER PROFILE MODULE ─── */
function renderProfileTab() {
  const t = T();
  const u = getCurrentUser();
  const verifiedMoodle = getVerifiedMoodleIdentity();
  let hemisProf = null;
  try { hemisProf = JSON.parse(localStorage.getItem("uwed_hemis_profile") || "null"); } catch (_) {}

  const av = document.getElementById("profAvatar");
  if (av) {
    const displayFull = (hemisProf && hemisProf.full_name) || (verifiedMoodle && verifiedMoodle.fullname) || [u.first_name, u.last_name].filter(Boolean).join(" ");
    const parts = displayFull.trim().split(/\s+/);
    const init = ((parts[0] || "").charAt(0) + (parts[1] || "").charAt(0)).toUpperCase();
    av.textContent = init || "UW";
  }
  const fn = document.getElementById("profFullName");
  if (fn) {
    fn.textContent =
      (hemisProf && hemisProf.full_name) ||
      (verifiedMoodle && verifiedMoodle.fullname) ||
      [u.first_name, u.last_name].filter(Boolean).join(" ") ||
      (t.profDefaultStudent || "UWED Talaba");
  }
  const un = document.getElementById("profUsername");
  if (un) un.textContent = u.username ? `@${u.username}` : (verifiedMoodle && verifiedMoodle.username ? `Moodle: ${verifiedMoodle.username}` : (u.phone || "UWED User"));

  const metaEl = document.getElementById("profAcademicMeta");
  if (metaEl) {
    const metaParts = [];
    if (hemisProf && hemisProf.faculty) metaParts.push(hemisProf.faculty);
    if (hemisProf && hemisProf.level) metaParts.push(hemisProf.level);
    if (hemisProf && hemisProf.group) metaParts.push(inLang(`Гр. ${hemisProf.group}`, `${hemisProf.group}-guruh`, `Group ${hemisProf.group}`));
    metaParts.push(`TG-ID: ${u.id}`);
    metaEl.textContent = metaParts.join(" · ");
  }

  const rb = document.getElementById("profRoleBadge");
  if (rb) {
    rb.textContent = STATE.isAdmin
      ? (t.profRoleAdmin || "ADMIN ⚡")
      : verifiedMoodle || hemisProf
      ? "VERIFIED ✅"
      : (t.profRoleStudent || "TALABA 🎓");
  }

  // 3-System Sync Status Pills (Moodle · HEMIS · Bot)
  const pMdl = document.getElementById("profPillMoodle");
  const pHem = document.getElementById("profPillHemis");
  const pBot = document.getElementById("profPillBot");
  if (pMdl) {
    if (verifiedMoodle) {
      pMdl.textContent = "🎓 Moodle ✅";
      pMdl.style.background = "rgba(16,185,129,0.16)";
      pMdl.style.borderColor = "rgba(16,185,129,0.4)";
      pMdl.style.color = "#34d399";
    } else {
      pMdl.textContent = inLang("🎓 Moodle: подключить →", "🎓 Moodle: ulaş →", "🎓 Moodle: connect →");
      pMdl.style.background = "rgba(245,158,11,0.14)";
      pMdl.style.borderColor = "rgba(245,158,11,0.35)";
      pMdl.style.color = "#fbbf24";
    }
  }
  if (pHem) {
    if (hemisProf) {
      pHem.textContent = `🏛 HEMIS ✅${hemisProf.group ? ` (${hemisProf.group})` : ""}`;
      pHem.style.background = "rgba(16,185,129,0.16)";
      pHem.style.borderColor = "rgba(16,185,129,0.4)";
      pHem.style.color = "#34d399";
    } else {
      pHem.textContent = inLang("🏛 HEMIS: войти →", "🏛 HEMIS: kiriş →", "🏛 HEMIS: sign in →");
      pHem.style.background = "rgba(56,189,248,0.12)";
      pHem.style.borderColor = "rgba(56,189,248,0.32)";
      pHem.style.color = "#38bdf8";
    }
  }
  if (pBot) {
    const botSynced = Boolean(STATE.serverMoodle && STATE.serverMoodle.connected);
    const dt = STATE.digestTime || localStorage.getItem("uwed_digest_time") || "07:45";
    pBot.textContent = botSynced ? inLang(`🤖 Бот ✅ (${dt})`, `🤖 Bot ✅ (${dt})`, `🤖 Bot ✅ (${dt})`) : inLang(`🤖 Уведомления (${dt})`, `🤖 Bildirişnomalar (${dt})`, `🤖 Notifications (${dt})`);
  }

  // Moodle Deadlines & HEMIS Attendance KPI tiles
  const dlVal = document.getElementById("profMoodleDlVal");
  if (dlVal) {
    if (verifiedMoodle) {
      const dlCount = (verifiedMoodle.deadlines || []).length;
      const grCount = (verifiedMoodle.grades || []).length;
      dlVal.style.color = dlCount > 0 ? "#fbbf24" : "#34d399";
      dlVal.textContent = inLang(`${dlCount} дедл. · ${grCount} оц.`, `${dlCount} dedlayn · ${grCount} baho`, `${dlCount} due · ${grCount} grades`);
    } else {
      dlVal.style.color = "var(--text-muted)";
      dlVal.textContent = inLang("Подключить →", "Ulaş →", "Connect →");
    }
  }
  const attVal = document.getElementById("profAttVal");
  if (attVal) {
    if (hemisProf && hemisProf.attendance) {
      const hrs = Number(hemisProf.attendance.total_hours || 0);
      attVal.style.color = hrs > 20 ? "#fb7185" : hrs > 0 ? "#fbbf24" : "#34d399";
      attVal.textContent = hrs > 0 ? inLang(`${hrs} ч пропусков`, `${hrs} soat NB`, `${hrs} h missed`) : inLang("0 ч, отлично!", "0 soat, a’lo!", "0 h, great!");
    } else {
      attVal.style.color = "#a78bfa";
      attVal.textContent = inLang("Войти в HEMIS →", "HEMISga kiriş →", "Sign in to HEMIS →");
    }
  }

  // Pinned Schedule (managed cleanly inside Profile)
  const pinVal = document.getElementById("profPinnedVal");
  const unpinBtn = document.getElementById("profUnpinBtn");
  const rawPin = localStorage.getItem("uwed_pinned_profile");
  if (pinVal) {
    if (rawPin) {
      try {
        const p = JSON.parse(rawPin);
        pinVal.textContent = toNewUz(p.title);
        if (unpinBtn) unpinBtn.style.display = "inline-block";
      } catch (_) {
        pinVal.textContent = "—";
        if (unpinBtn) unpinBtn.style.display = "none";
      }
    } else {
      pinVal.textContent = t.profNotPinned;
      if (unpinBtn) unpinBtn.style.display = "none";
    }
  }

  // GPA
  recalcGpaSummary();

  // Theme & Lang
  const pDark = document.getElementById("profThemeDark");
  const pLight = document.getElementById("profThemeLight");
  if (pDark) pDark.classList.toggle("active", STATE.theme === "dark");
  if (pLight) pLight.classList.toggle("active", STATE.theme === "light");

  ["uz", "ru", "en"].forEach((l) => {
    const btn = document.getElementById(`prof-lang-${l}`);
    if (btn) btn.classList.toggle("active", STATE.lang === l);
  });

  // Saved Events List
  const evList = document.getElementById("profSavedEvList");
  const evCnt = document.getElementById("profSavedEvCount");
  const evs = STATE.attendingEvents || [];
  if (evCnt) evCnt.textContent = `${evs.length} ${t.eventsCountUnit || "ta"}`;

  if (evList) {
    if (!evs.length) {
      evList.innerHTML = `<div class="empty-msg">${t.profEmptySaved || "Siz hali birorta tadbirga obuna bo'lmadingiz."}</div>`;
    } else {
      evList.innerHTML = evs
        .map(
          (ev) => `
          <div class="panel" style="margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
            <div style="min-width:0; flex:1;">
              <div style="font-size:13.5px; font-weight:800; color:var(--text);">${esc(toNewUz(ev.title))}</div>
              <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">📅 ${esc(ev.date || "")} · ⏰ ${esc(ev.time || "")} · 📍 ${esc(toNewUz(ev.location || "UWED"))}</div>
            </div>
            <button class="btn-sm" style="background:rgba(244,63,94,0.18); border-color:rgba(244,63,94,0.35); color:#fb7185;" onclick="toggleEventAttendance(${jsArg(ev.id)})">✕</button>
          </div>`
        )
        .join("");
    }
  }

  try { syncDigestTimeUI(); } catch (_) {}
  try { renderProfileCalendar(); } catch (_) {}
}

let _profCalSlotCache = {};
function openProfCalClass(key) {
  const p = _profCalSlotCache[key];
  if (!p) return;
  openClassDetailModal(p.ev, p.slot, p.ev.room_number || p.ev.r || "");
}

function selectProfileCalDay(d) {
  haptic("light");
  STATE.profCalDay = d;
  const base = STATE.profCalDate || getTashkentNow().toISOString().slice(0, 10);
  STATE.profCalDate = computeDateForWeekday(base, d);
  renderProfileCalendar();
}

function onProfileCalDatePick(dateStr) {
  if (!dateStr) return;
  STATE.profCalDate = dateStr;
  const dt = new Date(`${dateStr}T12:00:00Z`);
  const wd = dt.getUTCDay();
  STATE.profCalDay = wd === 0 ? 1 : wd;
  renderProfileCalendar();
}

async function renderProfileCalendar() {
  const strip = document.getElementById("profCalDayStrip");
  const out = document.getElementById("profCalDayItems");
  const picker = document.getElementById("profCalDatePicker");
  if (!strip || !out) return;

  const t = T();
  const cur = detectCurrentSlotAndDay();
  if (!STATE.profCalDay) STATE.profCalDay = cur.day || 1;
  if (!STATE.profCalDate) STATE.profCalDate = computeDateForWeekday(getTashkentNow().toISOString().slice(0, 10), STATE.profCalDay);
  if (picker && picker.value !== STATE.profCalDate) picker.value = STATE.profCalDate;

  // Render 6-day Mon–Sat strip with actual date numbers + colored event dots (cyan=class, amber=Moodle, rose=HEMIS exam, green=event)
  const mdl = getVerifiedMoodleIdentity();
  let hemisExamsAll = [];
  try {
    const hpCal = JSON.parse(localStorage.getItem("uwed_hemis_profile") || "null");
    hemisExamsAll = (hpCal && Array.isArray(hpCal.exams) ? hpCal.exams : []) || [];
  } catch (_) {}

  let stripHtml = "";
  for (let d = 1; d <= 6; d++) {
    const dIso = computeDateForWeekday(STATE.profCalDate, d);
    const dayNum = dIso.slice(8, 10);
    const act = Number(STATE.profCalDay) === d ? "active" : "";
    const hasCls = (STATE.pinnedScheduleEvents || []).some((e) => Number(e.week_day || e.d) === d);
    const hasMdl = Boolean(mdl && Array.isArray(mdl.deadlines) && mdl.deadlines.some((dl) => dl && dl.time && new Date((dl.time + 5 * 3600) * 1000).toISOString().slice(0, 10) === dIso));
    const hasEx = hemisExamsAll.some((ex) => ex && normalizeDateStr(ex.date) === dIso);
    const hasEv = (STATE.attendingEvents || []).some((e) => e && normalizeDateStr(e.date) === dIso);
    const dots =
      (hasCls ? `<span style="width:4px;height:4px;border-radius:50%;background:#38bdf8;"></span>` : "") +
      (hasMdl ? `<span style="width:4px;height:4px;border-radius:50%;background:#fbbf24;"></span>` : "") +
      (hasEx ? `<span style="width:4px;height:4px;border-radius:50%;background:#fb7185;"></span>` : "") +
      (hasEv ? `<span style="width:4px;height:4px;border-radius:50%;background:#34d399;"></span>` : "");
    stripHtml += `<div class="prof-cal-day-pill ${act}" onclick="selectProfileCalDay(${d})"><span>${t.daysShort[d]}</span><span class="cal-num">${dayNum}</span>${dots ? `<div style="display:flex;gap:2px;margin-top:2px;">${dots}</div>` : ""}</div>`;
  }
  strip.innerHTML = stripHtml;

  const rawPin = localStorage.getItem("uwed_pinned_profile");
  if (rawPin && (!Array.isArray(STATE.pinnedScheduleEvents) || !STATE.pinnedScheduleEvents.length)) {
    out.innerHTML = `<div class="empty-msg" style="padding:14px;">⏳ ${inLang("Загружаем расписание...", "Jadval yuklanmoqda...", "Loading the timetable...")}</div>`;
    await loadPinnedScheduleEvents();
  }

  _profCalSlotCache = {};
  const blocks = [];
  const dayClasses = (STATE.pinnedScheduleEvents || [])
    .filter((e) => Number(e.week_day || e.d) === Number(STATE.profCalDay))
    .sort((a, b) => Number(a.slot_id || a.s) - Number(b.slot_id || b.s));

  for (const ev of dayClasses) {
    const sid = Number(ev.slot_id || ev.s);
    const slotObj = STATE.slots.find((s) => Number(s.id) === sid) || { id: sid, start_time: "", end_time: "" };
    const key = `pc_${sid}_${blocks.length}`;
    _profCalSlotCache[key] = { ev, slot: slotObj };
    const rm = ev.room_number || ev.r || "—";
    const instr = toNewUz(ev.instructor || ev.i || "");
    const _k = classKind(ev);
    const _topic = (ev.lesson_name || ev.ln) && (ev.lesson_name || ev.ln) !== (ev.title || ev.t)
      ? `<div class="slot-topic">📖 ${esc(toNewUz(ev.lesson_name || ev.ln))}</div>` : "";
    blocks.push(`
      <div class="slot-row busy ${esc(_k.cls)}" onclick="openProfCalClass(${jsArg(key)})" style="margin-bottom:6px;">
        <div class="slot-time">${t.pairLabel(sid)}<span>${slotObj.start_time}–${slotObj.end_time}</span></div>
        <div class="slot-info">
          <div class="slot-subj">${_k.isExam ? "📝" : "📚"} ${esc(toNewUz(ev.title || ev.t || ev.lesson_name || "—"))}</div>
          ${kindBadges(ev)}
          <div class="slot-meta">🚪 ${esc(rm)}${esc(instr ? ` · ${instr}` : "")}</div>
          ${_topic}
        </div>
      </div>`);
  }

  // Attending campus events on this selected date
  const selIso = normalizeDateStr(STATE.profCalDate);
  const dayEvs = (STATE.attendingEvents || []).filter((e) => e && normalizeDateStr(e.date) === selIso);
  for (const cev of dayEvs) {
    blocks.push(`
      <div class="slot-row free" style="border-left:4px solid #38bdf8; background:rgba(56,189,248,0.08); margin-bottom:6px;">
        <div class="slot-time" style="color:#38bdf8;">🔔 EVENT<span>${esc(cev.time || "14:00")}</span></div>
        <div class="slot-info">
          <div class="slot-subj" style="color:#38bdf8;">📌 ${esc(toNewUz(cev.title))}</div>
          <div class="slot-meta">📍 ${esc(toNewUz(cev.location || "UWED"))} · 📡 ${esc(cev.channel_name || "@uwed_official")}</div>
        </div>
      </div>`);
  }

  // Moodle deadlines falling on this selected date
  if (mdl && Array.isArray(mdl.deadlines)) {
    for (const dl of mdl.deadlines) {
      if (!dl || !dl.time) continue;
      const dlIso = new Date((dl.time + 5 * 3600) * 1000).toISOString().slice(0, 10);
      if (dlIso === selIso) {
        const dlHm = new Date((dl.time + 5 * 3600) * 1000).toISOString().slice(11, 16);
        blocks.push(`
          <div class="slot-row" style="border-left:4px solid #f59e0b; background:rgba(245,158,11,0.1); margin-bottom:6px;">
            <div class="slot-time" style="color:#fbbf24;">⏳ MOODLE<span>${dlHm}</span></div>
            <div class="slot-info">
              <div class="slot-subj" style="color:#fbbf24;">📝 ${esc(dl.name || inLang("Задание", "Topşiriq", "Assignment"))}</div>
              <div class="slot-meta">📚 ${esc(dl.course || "Moodle")}</div>
            </div>
          </div>`);
      }
    }
  }

  // HEMIS Exams falling on this selected date
  for (const ex of hemisExamsAll) {
    if (!ex || normalizeDateStr(ex.date) !== selIso) continue;
    blocks.push(`
      <div class="slot-row" style="border-left:4px solid #fb7185; background:rgba(244,63,94,0.12); margin-bottom:6px;">
        <div class="slot-time" style="color:#fb7185;">📝 EXAM<span>${esc(ex.time || "09:00")}</span></div>
        <div class="slot-info">
          <div class="slot-subj" style="color:#fda4af;">🏛 ${esc(toNewUz(ex.subject || inLang("Экзамен", "Imtihon", "Exam")))}</div>
          <div class="slot-meta">${esc([ex.type || ex.exam_type, ex.room || ex.auditorium ? `🚪 ${ex.room || ex.auditorium}` : "", ex.teacher].filter(Boolean).join(" · "))}</div>
        </div>
      </div>`);
  }

  if (!blocks.length) {
    if (!rawPin) {
      out.innerHTML = `<div class="empty-msg" style="padding:14px;">${inLang("Закрепите своё расписание, чтобы видеть пары в календаре.", "Kalendarda darslarni kõriş uçun jadvalingizni biriktiring.", "Pin your timetable to see classes in the calendar.")}<div style="margin-top:8px;"><button class="btn-sm" onclick="switchTab('students')">📌 ${inLang("Выбрать группу / студента", "Guruh / talabani tanlaş", "Choose a group / student")}</button></div></div>`;
    } else {
      out.innerHTML = `<div class="empty-msg" style="padding:14px;">🎉 ${esc(inLang(`На ${selIso} пар, дедлайнов и событий нет!`, `${selIso} kuni dars va tadbirlar yõq!`, `No classes, deadlines or events on ${selIso}!`))}</div>`;
    }
  } else {
    out.innerHTML = blocks.join("");
  }
}

async function exportPinnedProfileIcs(period) {
  haptic("medium");
  const rawPin = localStorage.getItem("uwed_pinned_profile");
  if (!rawPin) {
    showToast(inLang("Сначала закрепите расписание!", "Avval jadvalingizni biriktiring!", "Pin your timetable first!"));
    switchTab("students");
    return;
  }
  const p = JSON.parse(rawPin);
  if (!Array.isArray(STATE.pinnedScheduleEvents) || !STATE.pinnedScheduleEvents.length) {
    await loadPinnedScheduleEvents();
  }
  showToast(await exportToBot({
    period,
    title: p.title || "UWED Schedule",
    date: STATE.profCalDate || getTashkentNow().toISOString().slice(0, 10),
    events: STATE.pinnedScheduleEvents || [],
  }));
}

async function testMyAlertsNow(btnEl) {
  if (!hasTelegramIdentity()) return showToast(T().needTelegram);
  haptic("medium");
  const orig = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = "⏳…";
  try {
    if (localStorage.getItem("uwed_pinned_profile")) await loadPinnedScheduleEvents();
    const res = await api("/api/telemetry?action=test_my_alerts", { body: {} });
    showToast(res.success ? T().testSent : T().botCantWrite);
  } catch (e) {
    showToast(`⚠️ ${apiErrorText(e)}`);
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = orig;
  }
}

function switchProfileSubTab(tab) {
  haptic("light");
  const map = { cal: ["profSubCal", "profPaneCal"], notify: ["profSubNotify", "profPaneNotify"], settings: ["profSubSettings", "profPaneSettings"] };
  for (const [k, [btnId, paneId]] of Object.entries(map)) {
    const b = document.getElementById(btnId);
    const p = document.getElementById(paneId);
    if (b) b.classList.toggle("active", k === tab);
    if (p) p.style.display = k === tab ? "block" : "none";
  }
  if (tab === "cal") renderProfileCalendar();
  if (tab === "notify") syncDigestTimeUI();
}

function openPinnedWeekFromProfile() {
  STATE.modalViewMode = "week";
  openPinnedProfileFromAnywhere();
}

function openPinnedProfileFromAnywhere() {
  haptic("medium");
  const rawPin = localStorage.getItem("uwed_pinned_profile");
  if (rawPin) {
    try {
      const p = JSON.parse(rawPin);
      if (p.kind === "STREAM") openStreamModal(p.id);
      else openPersonModal(p.kind, p.id, p.title);
    } catch (_) {
      switchTab("students");
    }
  } else {
    switchTab("students");
  }
}

function clearLocalDataAndReload() {
  haptic("medium");
  if (confirm("Rostdan ham barcha kesh va saqlangan ma'lumotlarni tozalamoqchimisiz?")) {
    localStorage.clear();
    location.reload();
  }
}
