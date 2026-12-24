/* ── CAMPUS EVENTS CALENDAR TAB ── */
function selectEventCat(cat) {
  haptic("light");
  STATE.eventCat = cat;
  const map = {
    all: "evCatAll",
    diplomacy: "evCatDip",
    clubs: "evCatClubs",
    career: "evCatCareer",
    campus: "evCatCampus",
  };
  for (const [k, id] of Object.entries(map)) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("active", k === cat);
  }
  renderEventsTab();
}

function selectEventChannel(ch) {
  haptic("light");
  STATE.eventChannel = ch;
  renderEventsTab();
}

function openTgPostLink(url) {
  haptic("light");
  if (!url) return;
  if (tg && typeof tg.openTelegramLink === "function" && /^https?:\/\/(t\.me|telegram\.me)\//i.test(url)) {
    tg.openTelegramLink(url);
  } else if (tg && typeof tg.openLink === "function") {
    tg.openLink(url);
  } else {
    window.open(url, "_blank");
  }
}

// ==========================================
// SMART EVENT & TIMETABLE CONFLICT ENGINE
// ==========================================
function normalizeDateStr(dStr) {
  if (!dStr) return "";
  const s = String(dStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (m) {
    const day = m[1].padStart(2, "0");
    const month = m[2].padStart(2, "0");
    const year = m[3];
    return `${year}-${month}-${day}`;
  }
  return s;
}

function getWeekdayFromDate(dStr) {
  const norm = normalizeDateStr(dStr);
  if (!norm || norm.length < 10) return null;
  const d = new Date(`${norm}T12:00:00Z`);
  if (isNaN(d.getTime())) return null;
  let w = d.getUTCDay();
  return w === 0 ? 7 : w; // 1=Mon .. 7=Sun
}

function parseTimeToMinutes(tStr) {
  if (!tStr) return null;
  const m = String(tStr).match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

function getEventTimeRange(timeStr) {
  if (!timeStr) return { start: 14 * 60, end: 15 * 60 + 20 };
  const parts = String(timeStr).split(/[–-]/);
  const startMin = parseTimeToMinutes(parts[0]);
  if (startMin === null) return { start: 14 * 60, end: 15 * 60 + 20 };
  let endMin = parts[1] ? parseTimeToMinutes(parts[1]) : null;
  if (endMin === null || endMin <= startMin) {
    endMin = startMin + 75; // standard university pair length
  }
  return { start: startMin, end: endMin };
}

function doesEventOverlapSlot(event, slotObj) {
  if (!event || !slotObj) return false;
  const evRange = getEventTimeRange(event.time);
  const slotStart = parseTimeToMinutes(slotObj.start_time);
  const slotEnd = parseTimeToMinutes(slotObj.end_time);
  if (slotStart === null || slotEnd === null) return false;
  return Math.max(evRange.start, slotStart) < Math.min(evRange.end, slotEnd);
}

const readPin = () => readJson("uwed_pinned_profile");

/** Tell the bot whose timetable to follow. `events` belong to the week `week`. */
function syncSubscription(pin, events = null, week = null) {
  if (!hasTelegramIdentity()) return Promise.resolve(null);
  const cached = (events || []).slice(0, 80).map((e) => ({
    d: Number(e.week_day || e.d || 0),
    s: Number(e.slot_id || e.s || 0),
    t: String(e.title || e.t || e.lesson_name || "").slice(0, 90),
    r: String(e.room_number || e.r || "").slice(0, 24),
    i: String(e.instructor || e.i || "").slice(0, 60),
  }));
  return apiQuiet("/api/telemetry", {
    action: events ? "sync_schedule_cache" : "pin_profile",
    detail: `${pin.kind}:${pin.title || pin.id}`,
    subscription: { kind: pin.kind, target_id: pin.id, title: pin.title, lang: STATE.lang, notify: true, ...(cached.length ? { cached_events: cached, week } : {}) },
  });
}

/** Load the pinned timetable: the saved copy at once, then the current one. */
async function loadPinnedScheduleEvents() {
  const pin = readPin();
  Object.assign(STATE, { pinnedWeeks: {}, pinnedWeeksAsked: new Set(), pinnedWeek: computeDateForWeekday(null, 1) });
  if (!pin) return (STATE.pinnedScheduleEvents = []);
  const cacheKey = `uwed_sched_${pin.kind}_${pin.id}`;
  const cached = readJson(cacheKey, []);
  if (Array.isArray(cached) && cached.length) STATE.pinnedScheduleEvents = cached;

  const loaded = await loadPersonSchedule(pin.kind, pin.id);
  // An empty week is a real answer (holidays); a failed request is not.
  if (loaded.live || loaded.events.length) {
    STATE.pinnedScheduleEvents = loaded.events;
    if (loaded.week) STATE.pinnedWeek = loaded.week;
    saveJson(cacheKey, loaded.events);
  }
  if (loaded.live && loaded.events.length) {
    // Write to the database only when something has changed.
    const stamp = JSON.stringify([pin.id, loaded.week, STATE.lang, loaded.events.map((e) => [e.week_day, e.slot_id, e.title, e.room_number])]);
    if (localStorage.getItem("uwed_synced_schedule") !== stamp) {
      const res = await syncSubscription(pin, loaded.events, loaded.week);
      if (res && res.success) try { localStorage.setItem("uwed_synced_schedule", stamp); } catch (_) { /* storage is full */ }
    }
  }
  return STATE.pinnedScheduleEvents || [];
}

/** Pinned classes of a week (by its Monday), or null when they are not loaded. */
function pinnedWeekEvents(monday) {
  const known = (STATE.pinnedWeeks || {})[monday];
  if (known) return known;
  const list = STATE.pinnedScheduleEvents || [];
  return monday === STATE.pinnedWeek && list.length ? list : null;
}

/** Load the pinned timetable for the weeks of these events. Tells whether anything new arrived. */
async function loadPinnedWeeks(events) {
  const pin = readPin();
  if (!pin || pin.kind === "STREAM") return false;
  const weeks = [...new Set(events.map((ev) => normalizeDateStr(ev.date)).filter(Boolean).map((d) => computeDateForWeekday(d, 1)))]
    .filter((w) => w >= computeDateForWeekday(null, 1) && !pinnedWeekEvents(w) && !STATE.pinnedWeeksAsked.has(w)).slice(0, 4);
  let added = false;
  await Promise.all(weeks.map(async (week) => {
    STATE.pinnedWeeksAsked.add(week);
    try {
      const data = await api(`/api/uwed?action=events&type=${pin.kind}&id=${encodeURIComponent(pin.id)}&date=${week}&lang=${encodeURIComponent(STATE.lang)}`);
      if (!Array.isArray(data.data) || data.fallback || data.stale) return;
      STATE.pinnedWeeks[week] = data.data;
      added = true;
    } catch (e) {
      STATE.pinnedWeeksAsked.delete(week); // ask again next time
    }
  }));
  return added;
}

function checkEventTimetableConflict(event) {
  if (!event) return null;
  const evDate = normalizeDateStr(event.date);
  const wday = getWeekdayFromDate(evDate);
  if (!wday || wday === 7) {
    return { hasConflict: false, isDayOff: true, wday: 7 };
  }

  const schedEvents = pinnedWeekEvents(computeDateForWeekday(evDate, 1));
  if (!schedEvents) return null; // that week's timetable is not known

  const dayClasses = schedEvents.filter((c) => Number(c.week_day) === wday);
  if (!dayClasses.length) {
    return { hasConflict: false, isFreeDay: true, wday };
  }

  for (const c of dayClasses) {
    const slotObj = STATE.slots.find((s) => Number(s.id) === Number(c.slot_id));
    if (slotObj && doesEventOverlapSlot(event, slotObj)) {
      return {
        hasConflict: true,
        conflictingClass: c,
        slot: slotObj,
        wday,
        date: evDate,
        eventTime: event.time,
      };
    }
  }

  return { hasConflict: false, isFreeWindow: true, wday };
}

function openConflictModal(ev, conflict) {
  const t = T();
  const modal = document.getElementById("conflictModal");
  const body = document.getElementById("conflictModalBody");
  const btnConfirm = document.getElementById("btnConflictConfirm");
  document.getElementById("conflictModalTitle").textContent = t.evConflictClashModalTitle;
  document.getElementById("btnConflictCancel").textContent = t.evConflictCancel;
  btnConfirm.textContent = t.evConflictAddAnyway;

  const title = toNewUz(ev[`title_${STATE.lang}`] || ev.title_uz || ev.title || "");
  const classTitle = toNewUz(conflict.conflictingClass.title || conflict.conflictingClass.lesson_name || "Dars");
  const room = conflict.conflictingClass.room_number || "JIDU";
  const slotTime = `${conflict.slot.start_time}–${conflict.slot.end_time}`;
  const slotName = t.pairLabel(conflict.slot.id);

  body.innerHTML = `
    <div style="background:rgba(244,63,94,0.12); border:1px solid rgba(244,63,94,0.35); border-radius:12px; padding:12px; margin-bottom:12px;">
      <div style="font-size:12px; font-weight:800; color:#fb7185; text-transform:uppercase; margin-bottom:4px;">
        ⚠️ ${t.evClashBadge || "DARS BILAN TO'QNASHUV"}
      </div>
      <div style="font-size:12.5px; color:var(--text); line-height:1.45;">
        ${t.evConflictClashModalSub || "Ushbu tadbir sizning dars jadvalingiz bilan bir vaqtga to'g'ri kelmoqda:"}
      </div>
    </div>

    <div style="display:grid; grid-template-columns:1fr; gap:10px;">
      <div class="panel" style="border-left:4px solid #f43f5e; background:var(--bg-elevated); padding:10px 12px;">
        <div style="font-size:11px; font-weight:800; color:#fb7185; margin-bottom:3px;">
          📚 ${t.evClashYourClass || "SIZNING DARSINGIZ"}:
        </div>
        <div style="font-size:13.5px; font-weight:800; color:var(--text);">${esc(classTitle)}</div>
        <div style="font-size:11.5px; color:var(--text-sec); margin-top:3px;">
          🕒 ${esc(slotName)} (${esc(slotTime)}) · 🚪 ${esc(room)}
        </div>
      </div>

      <div class="panel" style="border-left:4px solid #38bdf8; background:var(--bg-elevated); padding:10px 12px;">
        <div style="font-size:11px; font-weight:800; color:#38bdf8; margin-bottom:3px;">
          🔔 ${t.evClashTargetEvent || "TANLANGAN TADBIR"}:
        </div>
        <div style="font-size:13.5px; font-weight:800; color:var(--text);">${esc(title)}</div>
        <div style="font-size:11.5px; color:var(--text-sec); margin-top:3px;">
          📅 ${esc(ev.date || "")} · ⏰ ${esc(ev.time || "14:00")} · 📍 ${esc(toNewUz(ev.location || "JIDU"))}
        </div>
      </div>
    </div>
  `;

  btnConfirm.onclick = () => {
    closeConflictModal();
    confirmToggleEventAttendance(ev.id, false);
  };

  modal.classList.add("open");
}

function closeConflictModal() {
  document.getElementById("conflictModal").classList.remove("open");
}

async function toggleEventAttendance(evId) {
  haptic("medium");
  const ev = (STATE.campusEvents || []).find((x) => x.id === evId);
  if (!ev) return;
  const isAlready = (STATE.attendingEvents || []).some((x) => x.id === evId);

  if (isAlready) {
    confirmToggleEventAttendance(evId, true);
    return;
  }

  // Require Moodle identity verification before registering for an event (anti-impersonation)
  const verifiedMoodle = getVerifiedMoodleIdentity();
  if (!verifiedMoodle && !STATE.isAdmin) {
    STATE.pendingEventRegId = evId;
    showToast(inLang("🔒 Чтобы записаться, подтвердите личность через Moodle", "🔒 Yozilişdan oldin Moodle orqali şaxsingizni tasdiqlang", "🔒 Confirm who you are through Moodle to sign up"), 3400);
    switchTab("moodle");
    return;
  }

  await loadPinnedWeeks([ev]);
  const conflict = checkEventTimetableConflict(ev);
  if (conflict && conflict.hasConflict) {
    openConflictModal(ev, conflict);
    return;
  }

  confirmToggleEventAttendance(evId, false);
}

function setAttending(list) {
  STATE.attendingEvents = list;
  saveJson("uwed_attending_events", list);
  renderEventsTab();
  renderProfileTab();
  if (document.getElementById("detailModal").classList.contains("open")) renderModalContent();
}

async function confirmToggleEventAttendance(evId, isAlready) {
  const ev = (STATE.campusEvents || []).find((x) => x.id === evId) || (STATE.attendingEvents || []).find((x) => x.id === evId);
  if (!ev) return;
  const before = STATE.attendingEvents || [];
  const entry = {
    id: ev.id,
    title: toNewUz(ev[`title_${STATE.lang}`] || ev.title_uz || ev.title || ""),
    date: normalizeDateStr(ev.date) || STATE.selectedDateStr,
    time: ev.time || "14:00",
    location: ev.location || "UWED",
    channel_name: ev.channel_name || "@uwed_official",
    tg_link: ev.tg_link || "https://t.me/uwed_official",
  };
  setAttending(isAlready ? before.filter((x) => x.id !== evId) : [entry, ...before.filter((x) => x.id !== evId)]);
  if (!hasTelegramIdentity()) return showToast(T().needTelegram);
  try {
    const res = await api("/api/telemetry", { body: { action: "toggle_event_attendance", event_attendance: { ...entry, remove: isAlready } } });
    if (!res.success) throw new ApiError("server");
    setAttending(res.attending_events || []);
  } catch (e) {
    setAttending(before);
    showToast(`⚠️ ${apiErrorText(e)}`);
  }
}

function toggleEventSubmitForm() {
  if (!STATE.isAdmin) return;
  haptic("light");
  const p = document.getElementById("addEventFormPanel");
  p.style.display = p.style.display === "none" ? "block" : "none";
}

async function submitCampusEvent() {
  if (!STATE.isAdmin) return;
  haptic("medium");
  const title = (document.getElementById("evTitleInput").value || "").trim();
  if (!title) {
    document.getElementById("evTitleInput").focus();
    return;
  }
  const evPayload = {
    title,
    date: document.getElementById("evDateInput").value || STATE.selectedDateStr,
    time: document.getElementById("evTimeInput").value || "14:00",
    location: (document.getElementById("evLocInput").value || "UWED Campus").trim(),
    category: document.getElementById("evCatInput").value || "campus",
    tg_link: (document.getElementById("evLinkInput").value || "https://t.me/uwed_official").trim(),
    description: (document.getElementById("evDescInput").value || "").trim(),
    auto_approve: true,
  };

  try {
    const res = await api("/api/telemetry", { body: { action: "submit_campus_event", detail: title, campus_event: evPayload } });
    if (!res.success) throw new ApiError("server");
    STATE.campusEvents = res.campus_events || STATE.campusEvents;
  } catch (e) {
    return showToast(`⚠️ ${apiErrorText(e)}`);
  }
  document.getElementById("evTitleInput").value = "";
  document.getElementById("evDescInput").value = "";
  document.getElementById("addEventFormPanel").style.display = "none";
  renderEventsTab();
}

function setEventSort(mode) {
  haptic("light");
  STATE.eventSort = mode;
  STATE.eventsPage = 1;
  ["date", "new", "attending", "past"].forEach((k) => {
    const id = { date: "evSortDate", new: "evSortNew", attending: "evSortAttending", past: "evSortPast" }[k];
    const el = document.getElementById(id);
    if (el) el.classList.toggle("active", k === mode);
  });
  renderEventsTab();
}

function toggleEventExpand(evId) {
  haptic("light");
  if (STATE.expandedEvents.has(evId)) {
    STATE.expandedEvents.delete(evId);
  } else {
    STATE.expandedEvents.add(evId);
  }
  renderEventsTab();
}

function loadMoreEvents() {
  haptic("medium");
  STATE.eventsPage += 1;
  renderEventsTab();
}

function renderEventsTab() {
  const t = T();
  const box = document.getElementById("eventsListContainer");
  const chRow = document.getElementById("eventChannelChips");
  const pBox = document.getElementById("eventsPaginationBox");
  if (!box) return;

  if (chRow) {
    const channelSet = new Set(STATE.trackedChannels || ["uwed_official"]);
    for (const ev of STATE.campusEvents || []) {
      const chClean = String(ev.channel_handle || ev.channel_name || "")
        .replace(/^@/, "")
        .trim()
        .toLowerCase();
      if (chClean) channelSet.add(chClean);
    }
    const channelsArr = Array.from(channelSet);
    chRow.innerHTML = [
      `<div class="pill pill-sm ${STATE.eventChannel === "all" ? "active" : ""}" onclick="selectEventChannel('all')">${t.evAllChannels}</div>`,
      ...channelsArr.map(
        (ch) =>
          `<div class="pill pill-sm ${STATE.eventChannel === ch ? "active" : ""}" onclick="selectEventChannel(${jsArg(ch)})">📡 @${esc(ch)}</div>`
      ),
    ].join("");
  }

  const attendingIds = new Set((STATE.attendingEvents || []).map((x) => x.id));
  const todayIso = getTashkentNow().toISOString().slice(0, 10);
  const isEventPast = (ev) => {
    const dStr = normalizeDateStr(ev && ev.date);
    return Boolean(dStr && /^\d{4}-\d{2}-\d{2}$/.test(dStr) && dStr < todayIso);
  };

  const baseFiltered = (STATE.campusEvents || []).filter((ev) => {
    const catOk = STATE.eventCat === "all" || ev.category === STATE.eventCat;
    const chClean = String(ev.channel_handle || ev.channel_name || "")
      .replace(/^@/, "")
      .trim()
      .toLowerCase();
    const chOk = STATE.eventChannel === "all" || chClean === STATE.eventChannel;
    return catOk && chOk;
  });

  const pastCount = baseFiltered.filter(isEventPast).length;
  const pastChip = document.getElementById("evSortPast");
  if (pastChip) {
    const isRu = STATE.lang === "ru";
    pastChip.textContent = inLang(`📦 Прошедшие (${pastCount})`, `📦 Õtganlar (${pastCount})`, `📦 Past (${pastCount})`);
  }

  let list = baseFiltered.filter((ev) => {
    if (STATE.eventSort === "attending") return attendingIds.has(ev.id);
    if (STATE.eventSort === "past") return isEventPast(ev);
    // Default ("date" & "new"): hide expired/past events so only upcoming & current show at top!
    return !isEventPast(ev);
  });

  if (STATE.eventSort === "date") {
    list.sort((a, b) => {
      const da = (normalizeDateStr(a.date) || "9999-12-31") + " " + (a.time || "23:59");
      const db = (normalizeDateStr(b.date) || "9999-12-31") + " " + (b.time || "23:59");
      return da.localeCompare(db);
    });
  } else if (STATE.eventSort === "past") {
    // Most recently passed first
    list.sort((a, b) => {
      const da = (normalizeDateStr(a.date) || "0000-01-01") + " " + (a.time || "00:00");
      const db = (normalizeDateStr(b.date) || "0000-01-01") + " " + (b.time || "00:00");
      return db.localeCompare(da);
    });
  } else if (STATE.eventSort === "new") {
    list.sort((a, b) => {
      const idDiff = Number(String(b.id || "").replace(/\D/g, "") || 0) - Number(String(a.id || "").replace(/\D/g, "") || 0);
      if (idDiff !== 0) return idDiff;
      return (normalizeDateStr(b.date) || "").localeCompare(normalizeDateStr(a.date) || "");
    });
  }

  const hasPinned = Boolean(localStorage.getItem("uwed_pinned_profile"));
  const pinPromptHtml = !hasPinned
    ? `<div style="margin-bottom:12px; padding:10px 12px; border-radius:12px; background:rgba(56,189,248,0.1); border:1px dashed rgba(56,189,248,0.38); font-size:12px; color:#38bdf8; display:flex; justify-content:space-between; align-items:center; gap:8px;">
         <span>${t.evPinHint || "💡 Darslar bilan to'qnashuvlarni ko'rish uchun shaxsiy jadvalingizni biriktiring"}</span>
         <button class="btn-sm" style="padding:4px 10px; font-size:11px; flex-shrink:0;" onclick="switchTab('students')">${t.pinBtn || "📌 Tanlash"}</button>
       </div>`
    : "";

  if (!list.length) {
    const pastBtn = STATE.eventSort !== "past" && pastCount > 0
      ? `<div style="margin-top:10px;"><button class="btn-sm" onclick="setEventSort('past')">📦 ${esc(inLang(`Показать прошедшие (${pastCount})`, `Õtganlarni kõriş (${pastCount})`, `Show past events (${pastCount})`))}</button></div>`
      : "";
    const emptyTxt = STATE.eventSort === "date" || STATE.eventSort === "new"
      ? (inLang("Актуальных предстоящих мероприятий пока нет.", "Hozirça kutilayotgan yangi tadbirlar yõq.", "No upcoming events yet."))
      : t.evEmpty;
    box.innerHTML = `${pinPromptHtml}<div class="empty-msg">${esc(emptyTxt)}${pastBtn}</div>`;
    if (pBox) pBox.style.display = "none";
    return;
  }

  const pageSize = 10;
  const visibleCount = STATE.eventsPage * pageSize;
  const paged = list.slice(0, visibleCount);
  loadPinnedWeeks(paged).then((added) => { if (added && STATE.tab === "events") renderEventsTab(); });
  if (pBox) pBox.style.display = list.length > visibleCount ? "block" : "none";

  const catLabels = {
    diplomacy: t.evCatDip,
    clubs: t.evCatClubs,
    career: t.evCatCareer,
    campus: t.evCatCampus,
  };

  box.innerHTML = pinPromptHtml + paged
    .map((ev) => {
      const title = toNewUz(ev[`title_${STATE.lang}`] || ev.title_uz || ev.title || "");
      const rawDesc = toNewUz(ev[`desc_${STATE.lang}`] || ev.desc_uz || ev.description || "");
      const chName = ev.channel_name || (ev.channel_handle ? `@${ev.channel_handle}` : "@uwed_official");
      const postBadge = ev.post_id ? `${chName}/${ev.post_id}` : chName;
      const isAttending = attendingIds.has(ev.id);
      const isExp = STATE.expandedEvents.has(ev.id);
      const notifyBtnStyle = isAttending
        ? "background:rgba(16,185,129,0.22); border:1px solid rgba(16,185,129,0.5); color:#34d399;"
        : "background:rgba(56,189,248,0.16); border:1px solid rgba(56,189,248,0.38); color:#38bdf8;";
      const notifyBtnText = isAttending ? t.evNotifiedBtn : t.evNotifyBtn;
      const safeLink = encodeURI(String(ev.tg_link || "https://t.me/uwed_official")).replace(/'/g, "%27");

      let conflictHtml = "";
      const conflict = checkEventTimetableConflict(ev);
      if (conflict && conflict.hasConflict) {
        const classTitle = toNewUz(conflict.conflictingClass.title || conflict.conflictingClass.lesson_name || "Dars");
        conflictHtml = `
          <div class="event-conflict-badge conflict-busy">
            <span style="font-size:13px;">⚠️</span>
            <div style="min-width:0; flex:1;">
              <b>${t.evClashTitle || "Dars bilan to'qnashuv:"}</b> «${esc(classTitle)}»
              <div style="font-size:10.5px; opacity:0.85; margin-top:2px;">
                ${t.pairLabel(conflict.slot.id)} (${conflict.slot.start_time}–${conflict.slot.end_time}) · 🚪 ${esc(conflict.conflictingClass.room_number || "JIDU")}
              </div>
            </div>
          </div>
        `;
      } else if (conflict && (conflict.isFreeWindow || conflict.isFreeDay || conflict.isDayOff)) {
        conflictHtml = `
          <div class="event-conflict-badge conflict-free">
            <span style="font-size:12px;">🟢</span>
            <span><b>${esc(t.evConflictFree || "Bu vaqtda darsingiz yo'q (Bo'sh vaqt)")}</b></span>
          </div>
        `;
      }

      return `
        <div class="event-card" id="ev_${esc(ev.id)}">
          <div class="event-header-row">
            <span class="event-cat-badge">${esc(catLabels[ev.category] || t.evCatCampus)}</span>
            <span class="event-ch-badge" onclick="openTgPostLink(${jsArg(safeLink)})">📡 ${esc(postBadge)}</span>
          </div>
          <div class="event-time-bar">
            <span>📅 ${esc(ev.date || "")}</span>
            <span>⏰ ${esc(ev.time || "")}</span>
            <span>📍 ${esc(toNewUz(ev.location || "UWED"))}</span>
          </div>
          <div class="event-title">${esc(title)}</div>
          ${
            rawDesc
              ? `<div class="event-desc ${isExp ? "" : "collapsed"}" id="evDesc_${esc(ev.id)}">${esc(rawDesc)}</div>
                 ${
                   rawDesc.length > 130
                     ? `<button class="event-expand-btn" onclick="toggleEventExpand(${jsArg(ev.id)})">${isExp ? t.collapseLess : t.expandMore}</button>`
                     : ""
                 }`
              : ""
          }
          ${conflictHtml}
          <div class="event-meta" style="flex-wrap:wrap; gap:8px; margin-top:8px;">
            <span style="font-size:12px; color:var(--text-sec); font-weight:700;">📍 ${esc(toNewUz(ev.location || "UWED"))}</span>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn-sm" style="${notifyBtnStyle}" onclick="toggleEventAttendance(${jsArg(ev.id)})">${esc(notifyBtnText)}</button>
              <button class="btn-sm" onclick="openTgPostLink(${jsArg(safeLink)})">${t.evTgPost}</button>
            </div>
          </div>
        </div>
      `;
    })
    .join("");
}

/* Campus Matrix Tab */
function renderMapTab() {
  const t = T();
  const container = document.getElementById("mapContainer");
  let html = "";
  for (const b of ["A", "B", "D"]) {
    const floors = BLOCK_FLOORS[b];
    let floorRowsHtml = "";
    let totalFreeB = 0;
    let totalB = 0;

    for (const fl of floors) {
      let flRooms = STATE.rooms.filter(
        (r) => r.building === b && Number(r.floor) === fl && (STATE.includeOffices || isTeachingRoom(r))
      );
      if (flRooms.length === 0) {
        flRooms = STATE.rooms.filter((r) => r.building === b && Number(r.floor) === fl);
      }
      if (!flRooms.length) continue;

      const cells = flRooms
        .map((r) => {
          totalB++;
          const dayMap = getRoomDayEvents(r.id, STATE.day);
          const isBusy = Boolean(dayMap[STATE.slot]);
          if (!isBusy) totalFreeB++;
          return `<div class="cell ${isBusy ? "busy" : "free"}" onclick="openRoomModal(${jsArg(r.id)})">${esc(r.name)}</div>`;
        })
        .join("");

      floorRowsHtml += `
        <div class="matrix-row">
          <div class="matrix-fl">${fl}${t.floorShort}</div>
          <div class="matrix-cells">${cells}</div>
        </div>
      `;
    }

    html += `
      <div class="matrix-block">
        <div class="matrix-head">
          <span>${t.blockHeader(b, floors[floors.length - 1])}</span>
          <span style="font-size:12px; color:#34d399;">${t.freeOfTotal(totalFreeB, totalB)}</span>
        </div>
        ${floorRowsHtml}
      </div>
    `;
  }
  container.innerHTML = html;
}
