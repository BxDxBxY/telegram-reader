/** Load, groups, subjects and usual rooms of a teacher; computed by the server. */
function teacherCardHtml(p) {
  if (!p || !p.classes) return "";
  const t = T();
  const load = {
    light: inLang("лёгкая неделя", "yengil hafta", "light week"),
    normal: inLang("обычная неделя", "odatiy hafta", "normal week"),
    high: inLang("плотная неделя", "ziç hafta", "busy week"),
  }[p.load] || "";
  const row = (label, html) => (html ? `<div class="teacher-row"><span>${label}</span><div>${html}</div></div>` : "");
  const chip = (text, onclick = "") => `<span class="teacher-chip"${onclick ? ` onclick="${onclick}" role="button"` : ""}>${esc(text)}</span>`;
  const rooms = p.rooms.map(({ name }) => {
    const room = STATE.rooms.find((r) => r.name === name);
    return chip(`🚪 ${name}`, room ? `openRoomModal(${jsArg(room.id)})` : "");
  });
  const free = p.windows.map((w) => `${t.daysShort[w.day]} ${w.start}–${w.end}`);
  return `
    <div class="panel teacher-card">
      <div class="teacher-sum">
${inLang("Занятий", "Darslar", "Classes")}: <b>${p.classes}</b> · ${inLang("часов", "soat", "hours")}: <b>${esc(p.hours)}</b> · ${inLang("дней", "kun", "days")}: <b>${p.active_days}</b> · ${load}
      </div>
      ${row(inLang("Группы", "Guruhlar", "Groups"), p.groups.slice(0, 14).map((g) => g.toUpperCase()).map((g) => chip(g, `openPersonModal('STUDENT', ${jsArg(`grp:${g}`)}, ${jsArg(inLang(`Группа ${g}`, `Guruh ${g}`, `Group ${g}`))})`)).join(""))}
      ${row(inLang("Предметы", "Fanlar", "Subjects"), p.subjects.map((x) => chip(toNewUz(x.name))).join(""))}
      ${row(inLang("Аудитории", "Xonalar", "Rooms"), rooms.join(""))}
      ${row(inLang("Окна между парами", "Darslar orasidagi bõş vaqt", "Gaps between classes"), free.slice(0, 8).map((x) => chip(x)).join(""))}
    </div>`;
}

function renderModalContent() {
  const t = T();
  const isRu = STATE.lang === "ru";
  const ctx = STATE.modalContext;
  if (!ctx) return;
  _modalSlotCache = {};
  const tapHintTxt = isRu ? "Нажмите для деталей →" : (STATE.lang === "en" ? "Tap for details →" : "Batafsil →");

  const viewMode = STATE.modalViewMode || "day";
  const dBtn = document.getElementById("modalModeDay");
  const wBtn = document.getElementById("modalModeWeek");
  const dayChipsEl = document.getElementById("modalDayChips");
  if (dBtn) dBtn.classList.toggle("active", viewMode === "day");
  if (wBtn) wBtn.classList.toggle("active", viewMode === "week");
  if (dayChipsEl) dayChipsEl.style.display = viewMode === "day" ? "flex" : "none";

  const curDateStr = ctx.selectedDateStr || computeDateForWeekday(STATE.selectedDateStr, ctx.day);
  const dp = document.getElementById("modalDatePicker");
  if (dp && dp.value !== curDateStr) dp.value = curDateStr;

  let dayChipsHtml = "";
  for (let d = 1; d <= 6; d++) {
    const act = ctx.day === d ? "active" : "";
    const dStrShort = computeDateForWeekday(curDateStr, d).slice(8, 10);
    dayChipsHtml += `<div class="pill pill-sm ${act}" onclick="selectModalDay(${d})">${t.daysShort[d]} · ${dStrShort}</div>`;
  }
  if (dayChipsEl) dayChipsEl.innerHTML = dayChipsHtml;

  const body = document.getElementById("modalBody");
  if (ctx.loading) {
    body.innerHTML = `<div class="empty-msg">${t.loadingLive}</div>`;
    return;
  }
  if (ctx.error) {
    body.innerHTML = `<div class="empty-msg">⚠️ ${esc(ctx.error)}<br><button class="btn-sm" style="margin-top:10px;" onclick="loadModalEvents()">🔄 ${inLang("Повторить", "Qayta uriniş", "Try again")}</button></div>`;
    return;
  }
  const thisWeek = computeDateForWeekday(curDateStr, 1) === computeDateForWeekday(null, 1);
  const noteHtml = ctx.note ? `<div class="status-notice" style="margin:0 0 10px;">⚠️ ${esc(ctx.note)}</div>` : "";
  // "Now in room X" makes sense for the current week only.
  const topHtml = noteHtml + (ctx.kind === "ROOM" ? "" : (thisWeek ? buildPersonLiveRadarHtml(ctx.events || []) : "") + teacherCardHtml(ctx.profile));

  // FULL WEEK VIEW (Mon–Sat) for Student, Group, Professor OR Room!
  if (viewMode === "week") {
    const slotsList = STATE.slots.slice(0, 8);
    const daySections = [];
    for (let d = 1; d <= 6; d++) {
      const dayDate = computeDateForWeekday(curDateStr, d);
      const dayTitle = `${(t.daysFull && t.daysFull[d]) || t.daysShort[d]} · ${dayDate.slice(5)}`;
      const dayCards = [];

      if (ctx.kind === "ROOM") {
        const dm = getRoomDayEvents(ctx.id, d, ctx.roomEvents || undefined);
        for (const s of slotsList) {
          const sid = Number(s.id);
          const ev = dm[sid];
          if (!ev) continue;
          const sk = `wk_rm_${d}_${sid}`;
          _modalSlotCache[sk] = { ev, slot: s, roomName: ctx.room ? ctx.room.name : "" };
          const meta = [ev.grp ? `👥 ${ev.grp}` : "", toNewUz(ev.i)].filter(Boolean).join(" · ");
          dayCards.push(`
            <div class="slot-row busy" onclick="openClassDetailBySlot(${jsArg(sk)})" style="margin-bottom:5px;">
              <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
              <div class="slot-info">
                <div class="slot-subj">${esc(toNewUz(ev.t || "—"))}</div>
                ${meta ? `<div class="slot-meta">${esc(meta)}</div>` : ""}
              </div>
            </div>`);
        }
      } else {
        const dEvs = (ctx.events || []).filter((e) => Number(e.week_day || e.d) === d);
        const byS = {};
        for (const e of dEvs) {
          const sid = Number(e.slot_id || e.s);
          if (sid && !byS[sid]) byS[sid] = e;
        }
        for (const s of slotsList) {
          const sid = Number(s.id);
          const ev = byS[sid];
          if (!ev) continue;
          const sk = `wk_ps_${d}_${sid}`;
          _modalSlotCache[sk] = { ev, slot: s, roomName: ev.room_number || ev.r || "" };
          const rm = ev.room_number || ev.r || "—";
          const meta = [`🚪 ${rm}`, toNewUz(ev.instructor || ev.i), ev.groups ? `👥 ${ev.groups}` : ""].filter(Boolean).join(" · ");
          dayCards.push(`
            <div class="slot-row busy" onclick="openClassDetailBySlot(${jsArg(sk)})" style="margin-bottom:5px;">
              <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
              <div class="slot-info">
                <div class="slot-subj">${esc(toNewUz(ev.title || ev.t || ev.lesson_name || "—"))}</div>
                <div class="slot-meta">${esc(meta)}</div>
              </div>
            </div>`);
        }
      }

      daySections.push(`
        <div style="margin-bottom:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; padding:5px 10px; border-radius:9px; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.25); margin-bottom:6px;">
            <span style="font-size:12.5px; font-weight:800; color:#38bdf8;">📅 ${esc(dayTitle)}</span>
            <span style="font-size:11px; font-weight:700; color:var(--text-sec);">${esc(dayCards.length ? `${dayCards.length} ${inLang("пар", "dars", "classes")}` : (inLang("Свободно", "Bõş", "Free")))}</span>
          </div>
          ${dayCards.length ? dayCards.join("") : `<div style="font-size:11.5px; color:var(--text-muted); padding:4px 10px;">🟢 ${inLang("Пар нет", "Darslar yõq", "No classes")}</div>`}
        </div>`);
    }

    body.innerHTML = topHtml + daySections.join("");
    return;
  }

  if (ctx.kind === "ROOM") {
    const rName = ctx.room.name;
    const rep = STATE.roomReports[rName];
    const curStat = rep ? rep.status : "";
    const crowdBarHtml = `
      <div class="crowd-box">
        <div style="font-size:11.5px; font-weight:700; color:var(--text-sec);">${t.crowdHdr}</div>
        <div class="crowd-btns">
          <button class="crowd-btn ${curStat === "open" ? "active-open" : ""}" onclick="reportRoomCrowdStatus(${jsArg(rName)}, 'open')">${t.crowdOpen}</button>
          <button class="crowd-btn ${curStat === "busy_students" ? "active-busy" : ""}" onclick="reportRoomCrowdStatus(${jsArg(rName)}, 'busy_students')">${t.crowdBusy}</button>
          <button class="crowd-btn ${curStat === "locked" ? "active-locked" : ""}" onclick="reportRoomCrowdStatus(${jsArg(rName)}, 'locked')">${t.crowdLocked}</button>
        </div>
        ${formatCrowdTagHtml(rName, true)}
      </div>
    `;

    const dayMap = getRoomDayEvents(ctx.id, ctx.day, ctx.roomEvents || undefined);
    const slotsHtml = STATE.slots
      .slice(0, 8)
      .map((s) => {
        const sid = Number(s.id);
        const ev = dayMap[sid];
        if (ev) {
          const sk = `rm_${sid}`;
          _modalSlotCache[sk] = { ev, slot: s, roomName: rName };
          const _k = classKind(ev);
          const meta = [ev.c, ev.grp ? `👥 ${ev.grp}` : "", toNewUz(ev.sp), toNewUz(ev.i)].filter(Boolean).join(" · ");
          const topic = ev.ln && ev.ln !== ev.t ? `<div style="font-size:11px; color:#38bdf8; margin-top:2px;">📖 ${esc(toNewUz(ev.ln))}</div>` : "";
          return `
            <div class="slot-row busy ${esc(_k.cls)}" onclick="openClassDetailBySlot(${jsArg(sk)})">
              <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
              <div class="slot-info">
                <div class="slot-subj">${esc(toNewUz(ev.t || "—"))}</div>
                ${kindBadges(ev)}
                ${topic}
                <div class="slot-meta">${esc(meta)}</div>
                <div class="slot-tap-hint">ℹ️ ${tapHintTxt}</div>
              </div>
            </div>
          `;
        } else {
          return `
            <div class="slot-row free">
              <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
              <div class="slot-info">
                <div class="slot-subj" style="color: #34d399;">🟢 ${t.roomFreeSlot}</div>
                <div class="slot-meta">${t.roomFreeSub}</div>
              </div>
            </div>
          `;
        }
      })
      .join("");

    body.innerHTML = topHtml + (thisWeek ? crowdBarHtml : "") + slotsHtml;
    return;
  }

  // Check if user has registered to attend any Campus Events on this selected date (curDateStr)
  const dayAttendingEvents = (STATE.attendingEvents || []).filter(
    (cev) => cev && normalizeDateStr(cev.date) === normalizeDateStr(curDateStr)
  );

  const dayEvents = (ctx.events || []).filter((e) => Number(e.week_day) === Number(ctx.day));
  const bySlot = {};
  for (const e of dayEvents) {
    const sid = Number(e.slot_id);
    if (sid && !bySlot[sid]) bySlot[sid] = e;
  }

  const assignedEventIds = new Set();

  const slotsHtml = STATE.slots
    .slice(0, 8)
    .map((s) => {
      const sid = Number(s.id);
      const ev = bySlot[sid];
      const matchingEvent = dayAttendingEvents.find((cev) => doesEventOverlapSlot(cev, s));
      if (matchingEvent) assignedEventIds.add(matchingEvent.id);

      // CASE 1: CLASH between class and registered campus event!
      if (ev && matchingEvent) {
        const rm = ev.room_number || "?";
        const midtermBadge = " " + kindBadges(ev);
        const meta = [`🚪 ${rm}`, toNewUz(ev.instructor), ev.code, ev.groups ? `👥 ${ev.groups}` : "", toNewUz(ev.speciality_names)].filter(Boolean).join(" · ");
        const topic = ev.lesson_name && ev.lesson_name !== ev.title ? `<div style="font-size:11px; color:#38bdf8; margin-top:2px;">📖 ${esc(toNewUz(ev.lesson_name))}</div>` : "";
        return `
          <div class="slot-row conflict">
            <div class="slot-time" style="color:#fb7185;">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
            <div class="slot-info">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
                <span class="badge" style="background:#f43f5e; color:#fff; font-size:10px; font-weight:800; letter-spacing:0.3px;">⚠️ ${t.evClashBadge || "TO'QNASHUV"}</span>
                <span style="font-size:11px; color:#fb7185; font-weight:700;">${t.evClashNotice || "Dars va Tadbir bir vaqtda!"}</span>
              </div>
              <div class="slot-subj" style="color:var(--text); font-weight:800;">📚 ${esc(toNewUz(ev.title || ev.lesson_name || "—"))}${midtermBadge}</div>
              ${topic}
              <div class="slot-meta">${esc(meta)}</div>
              <div style="margin-top:7px; padding:7px 10px; border-radius:8px; background:rgba(56,189,248,0.14); border:1px solid rgba(56,189,248,0.32);">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <span style="font-size:11.5px; font-weight:800; color:#38bdf8;">🔔 ${esc(toNewUz(matchingEvent.title))}</span>
                  <button class="btn-sm" style="padding:2px 7px; font-size:10.5px; background:rgba(244,63,94,0.2); color:#fb7185;" onclick="toggleEventAttendance(${jsArg(matchingEvent.id)})">✕</button>
                </div>
                <div style="font-size:11px; color:var(--text-sec); margin-top:2px;">⏰ ${esc(matchingEvent.time || "")} · 📍 ${esc(toNewUz(matchingEvent.location || "UWED"))} · 📡 ${esc(matchingEvent.channel_name || "@uwed_official")}</div>
              </div>
            </div>
          </div>
        `;
      }

      // CASE 2: No class, but registered event in this free window
      if (!ev && matchingEvent) {
        return `
          <div class="slot-row free" style="border-left: 4px solid #38bdf8; background: rgba(56,189,248,0.08);">
            <div class="slot-time" style="color:#38bdf8;">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
            <div class="slot-info">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:3px;">
                <span class="badge" style="background:rgba(56,189,248,0.22); color:#38bdf8; font-size:10px; font-weight:800;">🔔 ${t.evBookedBadge || "YOZILGAN TADBIR"}</span>
                <button class="btn-sm" style="padding:2px 7px; font-size:10.5px; background:rgba(244,63,94,0.18); color:#fb7185;" onclick="toggleEventAttendance(${jsArg(matchingEvent.id)})">✕</button>
              </div>
              <div class="slot-subj" style="color:#38bdf8; font-weight:800;">📌 ${esc(toNewUz(matchingEvent.title))}</div>
              <div class="slot-meta" style="color:var(--text-sec);">⏰ ${esc(matchingEvent.time || "")} · 📍 ${esc(toNewUz(matchingEvent.location || "UWED"))} · 📡 ${esc(matchingEvent.channel_name || "@uwed_official")}</div>
            </div>
          </div>
        `;
      }

      // CASE 3: Normal class
      if (ev) {
        const sk = `ps_${sid}`;
        _modalSlotCache[sk] = { ev, slot: s, roomName: ev.room_number || "" };
        const rm = ev.room_number || "?";
        const midtermBadge = " " + kindBadges(ev);
        const meta = [`🚪 ${rm}`, toNewUz(ev.instructor), ev.code, ev.groups ? `👥 ${ev.groups}` : "", toNewUz(ev.speciality_names)].filter(Boolean).join(" · ");
        const topic = ev.lesson_name && ev.lesson_name !== ev.title ? `<div style="font-size:11px; color:#38bdf8; margin-top:2px;">📖 ${esc(toNewUz(ev.lesson_name))}</div>` : "";
        return `
          <div class="slot-row busy" onclick="openClassDetailBySlot(${jsArg(sk)})">
            <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
            <div class="slot-info">
              <div class="slot-subj">${esc(toNewUz(ev.title || ev.lesson_name || "—"))}${midtermBadge}</div>
              ${topic}
              <div class="slot-meta">${esc(meta)}</div>
              <div class="slot-tap-hint">ℹ️ ${tapHintTxt}</div>
            </div>
          </div>
        `;
      }

      // CASE 4: Normal free slot
      return `
        <div class="slot-row free">
          <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
          <div class="slot-info">
            <div class="slot-subj" style="color: var(--text-muted);">${t.personFreeSlot}</div>
          </div>
        </div>
      `;
    })
    .join("");

  // Render any evening / after-class events that did not overlap slots 1..8
  const unassignedEvents = dayAttendingEvents.filter((cev) => !assignedEventIds.has(cev.id));
  const afterClassHtml = unassignedEvents.length
    ? `
      <div style="margin-top:14px;">
        <div style="font-size:12px; font-weight:800; color:#38bdf8; text-transform:uppercase; margin-bottom:6px;">
          ${t.evAfterClassesTitle || "🌙 Darsdan keyingi tadbirlar"}
        </div>
        ${unassignedEvents
          .map(
            (cev) => `
            <div class="slot-row warn" style="border-left-color:#38bdf8; background:rgba(56,189,248,0.1);">
              <div class="slot-time">🔔 EVENT<span>${esc(cev.time || "14:00")}</span></div>
              <div class="slot-info">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div class="slot-subj" style="color:#38bdf8;">📌 ${esc(toNewUz(cev.title))}</div>
                  <button class="btn-sm" style="padding:2px 7px; font-size:10.5px; background:rgba(244,63,94,0.18); color:#fb7185;" onclick="toggleEventAttendance(${jsArg(cev.id)})">✕</button>
                </div>
                <div class="slot-meta">📍 ${esc(cev.location || "UWED")} · 📡 ${esc(cev.channel_name || "@uwed_official")}</div>
              </div>
            </div>
          `
          )
          .join("")}
      </div>
    `
    : "";

  body.innerHTML = topHtml + slotsHtml + afterClassHtml;
}

function closeModal() {
  document.getElementById("detailModal").classList.remove("open");
  const rb = document.getElementById("modalRenameBar");
  if (rb) rb.style.display = "none";
  const hBox = document.getElementById("heroGlobalSearchResults");
  if (hBox) hBox.style.display = "none";
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

function savePinnedProfile(kind, id, title) {
  haptic("medium");
  localStorage.setItem("uwed_pinned_profile", JSON.stringify({ kind, id, title }));
  syncSubscription({ kind, id, title }).then(loadPinnedScheduleEvents).then(() => {
    renderEventsTab();
    renderProfileTab();
    renderHomeDashboard();
  });
  renderSavedProfileBanner();
  const pinBtn = document.getElementById("modalPinBtn");
  if (pinBtn) pinBtn.textContent = T().pinnedBtn;
  showToast(hasTelegramIdentity() ? T().pinSaved : T().pinSavedLocal);
}

function removePinnedProfile() {
  localStorage.removeItem("uwed_pinned_profile");
  Object.assign(STATE, { pinnedScheduleEvents: [], pinnedWeeks: {}, pinnedWeeksAsked: new Set() });
  localStorage.removeItem("uwed_synced_schedule");
  if (hasTelegramIdentity()) apiQuiet("/api/telemetry", { action: "unpin_profile", subscription: { target_id: "none", remove: true } });
  renderSavedProfileBanner();
  renderEventsTab();
  renderProfileTab();
  showToast(T().pinRemoved);
}

function renderSavedProfileBanner() {
  // Kept permanently hidden per UX preference: saved schedule lives cleanly in Profile tab
  const banner = document.getElementById("savedProfileBanner");
  if (banner) {
    banner.style.display = "none";
    banner.innerHTML = "";
  }
}
