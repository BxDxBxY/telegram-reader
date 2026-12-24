/* Direct In-Bot Schedule Export (Daily / Weekly / Monthly — Zero External Links!) */
async function sendScheduleToBot(period = "weekly") {
  haptic("medium");
  const ctx = STATE.modalContext;
  if (!ctx) return;
  const t = T();
  const u = getCurrentUser();
  const btnId = period === "daily" ? "btnDlDaily" : period === "monthly" ? "btnDlMonthly" : "btnDlWeekly";
  const btnEl = document.getElementById(btnId);
  const origTxt = btnEl ? btnEl.textContent : "";
  if (btnEl) btnEl.textContent = "⏳...";

  let evList = ctx.events || [];
  if (ctx.kind === "ROOM") {
    const rawRoomEvs = STATE.eventsByRoom[ctx.id] || [];
    evList = rawRoomEvs.map((e) => ({
      week_day: e.d,
      slot_id: e.s,
      title: e.t,
      instructor: e.i,
      code: e.c,
      room_number: ctx.room ? ctx.room.name : "",
    }));
  }

  try {
    const res = await fetch("/api/telemetry", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(tg && tg.initData ? { "X-Tg-Init-Data": tg.initData } : {}),
      },
      body: JSON.stringify({
        action: "send_schedule_to_bot",
        user: u,
        initData: tg && tg.initData ? tg.initData : "",
        period,
        title: ctx.title,
        date: ctx.selectedDateStr || STATE.selectedDateStr,
        events: evList,
        lang: STATE.lang,
      }),
    }).then((r) => r.json());

    if (btnEl) btnEl.textContent = origTxt;
    if (res && res.success) {
      const msg = res.empty
        ? (STATE.lang === "ru" ? "На выбранный период занятий не найдено." : "Tanlangan davr uçun darslar topilmadi.")
        : t.sentToBotAlert;
      if (tg && typeof tg.showAlert === "function") {
        tg.showAlert(msg);
      } else {
        showToast(msg);
      }
    }
  } catch (_) {
    if (btnEl) btnEl.textContent = origTxt;
  }
}

function computeDateForWeekday(baseDateStr, targetDay) {
  const dt = baseDateStr ? new Date(`${baseDateStr}T12:00:00Z`) : getTashkentNow();
  let wday = dt.getUTCDay();
  if (wday === 0) wday = 1;
  const diffToMon = 1 - wday;
  const out = new Date(dt);
  out.setUTCDate(dt.getUTCDate() + diffToMon + (Number(targetDay) - 1));
  return out.toISOString().slice(0, 10);
}

async function onModalDatePick(dateStr) {
  if (!dateStr || !STATE.modalContext) return;
  haptic("light");
  const dt = new Date(`${dateStr}T12:00:00Z`);
  let wday = dt.getUTCDay();
  if (wday === 0) wday = 1;
  STATE.selectedDateStr = dateStr;
  STATE.modalContext.selectedDateStr = dateStr;
  STATE.modalContext.day = wday;

  if (STATE.modalContext.kind === "TEACHER" || STATE.modalContext.kind === "STUDENT") {
    try {
      const res = await fetch(
        `/api/uwed?action=events&type=${STATE.modalContext.kind}&id=${encodeURIComponent(STATE.modalContext.id)}&date=${encodeURIComponent(dateStr)}&lang=${encodeURIComponent(STATE.lang)}`
      );
      const data = await res.json();
      if (Array.isArray(data.data)) {
        STATE.modalContext.events = data.data;
      }
    } catch (_) {}
  }
  renderModalContent();
}

/* Modal Details + Live Radar + Crowd Status */
async function openRoomModal(roomId) {
  haptic("medium");
  const t = T();
  const room = STATE.rooms.find((r) => r.id === roomId);
  if (!room) return;

  trackEvent("open_room", room.name);
  const dateForDay = computeDateForWeekday(STATE.selectedDateStr, STATE.day);
  STATE.modalContext = {
    kind: "ROOM",
    id: roomId,
    title: t.roomTitle(room.name),
    day: STATE.day,
    selectedDateStr: dateForDay,
    room,
  };
  document.getElementById("modalTitle").textContent = t.roomTitle(room.name);
  document.getElementById("modalSubtitle").textContent = `${t.types[room.type] || room.type} · ${room.capacity || "?"} ${t.seats} · ${room.building}, ${room.floor || "?"}${t.floorSuffix}`;
  document.getElementById("modalPinBtn").style.display = "none";
  const renBtnRoom = document.getElementById("modalRenameBtn");
  if (renBtnRoom) renBtnRoom.style.display = "none";
  addToSearchHistory({
    kind: "ROOM",
    id: roomId,
    title: t.roomTitle(room.name),
    sub: `${room.building}, ${room.floor || "?"}${t.floorSuffix}`,
  });
  const dp = document.getElementById("modalDatePicker");
  if (dp) dp.value = dateForDay;
  document.getElementById("detailModal").classList.add("open");
  renderModalContent();

  try {
    const res = await fetch(`/api/uwed?action=batch_room_events&ids=${encodeURIComponent(roomId)}&lang=${encodeURIComponent(STATE.lang)}`);
    const data = await res.json();
    if (data.success && data.events && Array.isArray(data.events[roomId])) {
      STATE.eventsByRoom[roomId] = data.events[roomId];
      if (STATE.modalContext && STATE.modalContext.id === roomId) renderModalContent();
    }
  } catch (_) {}
}

function renameCurrentStudentModal() {
  const ctx = STATE.modalContext;
  if (!ctx || ctx.kind !== "STUDENT") return;
  haptic("light");
  const bar = document.getElementById("modalRenameBar");
  const inp = document.getElementById("modalRenameInput");
  if (!bar || !inp) return;
  const isOpen = bar.style.display === "block";
  if (isOpen) {
    bar.style.display = "none";
    return;
  }
  inp.placeholder = STATE.lang === "ru" ? "Введите ФИО студента..." : "Talaba F.I.Sh. ni kiriting...";
  inp.value = getStudentAlias(ctx.id) || "";
  bar.style.display = "block";
  setTimeout(() => inp.focus(), 60);
}

function saveInlineStudentRename() {
  const ctx = STATE.modalContext;
  const bar = document.getElementById("modalRenameBar");
  const inp = document.getElementById("modalRenameInput");
  if (!ctx || ctx.kind !== "STUDENT" || !inp) return;
  const isRu = STATE.lang === "ru";
  const clean = (inp.value || "").trim();
  setStudentAlias(ctx.id, clean);
  const rawClean = String(ctx.rawTitle || ctx.title || "").replace(/^Talaba:\s*/i, "").replace(/^Студент:\s*/i, "");
  const newTitle = clean ? `${clean}${rawClean && !clean.includes(rawClean) ? ` (${rawClean})` : ""}` : ctx.rawTitle || ctx.title;
  ctx.title = newTitle;
  document.getElementById("modalTitle").textContent = newTitle;
  const pinBtn = document.getElementById("modalPinBtn");
  if (pinBtn) pinBtn.onclick = () => savePinnedProfile(ctx.kind, ctx.id, newTitle);
  addToSearchHistory({ kind: "STUDENT", id: ctx.id, title: newTitle, sub: ctx.resolvedGroup || "" });
  if (bar) bar.style.display = "none";
  inp.blur();
  showToast(clean ? (isRu ? `✅ Имя сохранено: ${clean}` : `✅ Ism saqlandi: ${clean}`) : (isRu ? "Имя сброшено" : "Ism o'chirildi"));
}

async function openPersonModal(type, id, title) {
  haptic("medium");
  const t = T();
  const alias = type === "STUDENT" ? getStudentAlias(id) : "";
  const rawTitle = title;
  const cleanRaw = String(title || "").replace(/^Talaba:\s*/i, "").replace(/^Студент:\s*/i, "").trim();
  let displayTitle = alias
    ? (cleanRaw && !alias.includes(cleanRaw) ? `${alias} (${cleanRaw})` : alias)
    : title;
  trackEvent(type === "TEACHER" ? "open_teacher" : "open_student", displayTitle);
  const dateForDay = computeDateForWeekday(STATE.selectedDateStr, STATE.day);
  STATE.modalContext = {
    kind: type,
    id,
    title: displayTitle,
    rawTitle,
    day: STATE.day,
    selectedDateStr: dateForDay,
    events: null,
    loading: true,
    resolvedGroup: "",
  };
  document.getElementById("modalTitle").textContent = displayTitle;
  document.getElementById("modalSubtitle").textContent = t.loadingLive;
  const pinBtn = document.getElementById("modalPinBtn");
  pinBtn.style.display = "inline-block";
  pinBtn.textContent = t.pinBtn;
  pinBtn.onclick = () => savePinnedProfile(type, id, STATE.modalContext.title);
  const renBtn = document.getElementById("modalRenameBtn");
  if (renBtn) {
    const isStuId = type === "STUDENT" && !String(id).startsWith("grp:");
    renBtn.style.display = isStuId ? "inline-block" : "none";
    renBtn.textContent = alias ? (STATE.lang === "ru" ? "✏️ Изм." : "✏️ Tahrir") : (STATE.lang === "ru" ? "✏️ Имя" : "✏️ Ism");
  }
  addToSearchHistory({
    kind: type,
    id,
    title: displayTitle,
    sub: type === "TEACHER" ? (STATE.lang === "ru" ? "Преподаватель" : "O'qituvchi") : (STATE.lang === "ru" ? "Студент" : "Talaba"),
  });
  const dp = document.getElementById("modalDatePicker");
  if (dp) dp.value = dateForDay;
  document.getElementById("detailModal").classList.add("open");
  renderModalContent();

  try {
    const res = await fetch(
      `/api/uwed?action=events&type=${type}&id=${encodeURIComponent(id)}&date=${encodeURIComponent(dateForDay)}&lang=${encodeURIComponent(STATE.lang)}`
    );
    const data = await res.json();
    let evList = Array.isArray(data.data) ? data.data : [];
    if (evList.length === 0 && (id.startsWith("grp:") || type === "STUDENT")) {
      // Instant client fallback: match group schedule from local snapshot
      const targetGrp = id.replace(/^grp[:_]/, "").toUpperCase();
      for (const r of STATE.rooms) {
        for (const ev of STATE.eventsByRoom[r.id] || []) {
          if (ev.g && ev.g.toUpperCase().includes(targetGrp)) {
            evList.push({
              week_day: ev.d,
              slot_id: ev.s,
              title: ev.t,
              instructor: ev.i,
              room_number: r.name || r.room_name,
              groups: ev.g,
              type: "PRACTICE",
              study_type: "LESSON",
            });
          }
        }
      }
    }
    STATE.modalContext.events = evList;
    STATE.modalContext.loading = false;

    // Enrich student metadata from API events (full name if present, group, speciality)
    let extraMeta = "";
    if (type === "STUDENT" && evList.length) {
      const sample = evList[0] || {};
      const grpSet = new Set();
      const specSet = new Set();
      let apiFullName = "";
      for (const ev of evList) {
        if (!apiFullName && ev.student_name && !/^\d+$/.test(String(ev.student_name).trim())) apiFullName = String(ev.student_name).trim();
        if (!apiFullName && ev.student_full_name && !/^\d+$/.test(String(ev.student_full_name).trim())) apiFullName = String(ev.student_full_name).trim();
        if (ev.groups) {
          const gRaw = Array.isArray(ev.groups) ? ev.groups.join(",") : String(ev.groups);
          gRaw
            .replace(/["'\[\]]/g, "")
            .split(/[,;]+/)
            .map((x) => x.trim())
            .filter(Boolean)
            .forEach((g) => grpSet.add(g));
        }
        if (ev.speciality_names) {
          const spRaw = Array.isArray(ev.speciality_names) ? ev.speciality_names[0] : String(ev.speciality_names);
          const spClean = String(spRaw || "").replace(/["'\[\]]/g, "").trim();
          if (spClean) specSet.add(spClean);
        }
      }
      const grpLabel = Array.from(grpSet).slice(0, 2).join(", ");
      const specLabel = Array.from(specSet)[0] || "";
      STATE.modalContext.resolvedGroup = grpLabel;
      if (apiFullName && !alias) {
        setStudentAlias(id, apiFullName);
        const enrichedTitle = cleanRaw && !apiFullName.includes(cleanRaw) ? `${toNewUz(apiFullName)} (${cleanRaw})` : toNewUz(apiFullName);
        STATE.modalContext.title = enrichedTitle;
        document.getElementById("modalTitle").textContent = enrichedTitle;
      }
      extraMeta = [grpLabel ? `👥 ${grpLabel}` : "", specLabel ? toNewUz(specLabel).slice(0, 32) : ""].filter(Boolean).join(" · ");
      if (grpLabel) {
        addToSearchHistory({ kind: "STUDENT", id, title: STATE.modalContext.title, sub: grpLabel });
      }
    }
    document.getElementById("modalSubtitle").textContent = extraMeta
      ? `${extraMeta} · ${T().liveLoaded(evList.length)}`
      : T().liveLoaded(evList.length);
    renderModalContent();
  } catch (_) {
    STATE.modalContext.loading = false;
    STATE.modalContext.events = [];
    renderModalContent();
  }
}

function openStreamModal(streamCode) {
  haptic("medium");
  const t = T();
  trackEvent("open_student", `stream:${streamCode}`);
  const evList = [];
  for (const r of STATE.rooms) {
    for (const ev of STATE.eventsByRoom[r.id] || []) {
      if (ev.c === streamCode || ev.t === streamCode) {
        evList.push({
          week_day: ev.d,
          slot_id: ev.s,
          title: ev.t,
          instructor: ev.i,
          code: ev.c,
          speciality_names: ev.sp,
          room_number: r.name,
        });
      }
    }
  }
  const dateForDay = computeDateForWeekday(STATE.selectedDateStr, STATE.day);
  STATE.modalContext = {
    kind: "STREAM",
    id: streamCode,
    title: `${t.streamItem}: ${streamCode}`,
    day: STATE.day,
    selectedDateStr: dateForDay,
    events: evList,
    loading: false,
  };
  document.getElementById("modalTitle").textContent = `${t.streamItem}: ${streamCode}`;
  document.getElementById("modalSubtitle").textContent = t.liveLoaded(evList.length);
  const pinBtn = document.getElementById("modalPinBtn");
  pinBtn.style.display = "inline-block";
  pinBtn.textContent = t.pinBtn;
  pinBtn.onclick = () => savePinnedProfile("STREAM", streamCode, streamCode);
  const dp = document.getElementById("modalDatePicker");
  if (dp) dp.value = dateForDay;
  document.getElementById("detailModal").classList.add("open");
  renderModalContent();
}

function selectModalDay(d) {
  haptic("light");
  if (!STATE.modalContext) return;
  STATE.modalContext.day = d;
  const newDateStr = computeDateForWeekday(STATE.modalContext.selectedDateStr || STATE.selectedDateStr, d);
  STATE.modalContext.selectedDateStr = newDateStr;
  const dp = document.getElementById("modalDatePicker");
  if (dp) dp.value = newDateStr;
  renderModalContent();
}

function buildPersonLiveRadarHtml(eventsList) {
  const t = T();
  const cur = detectCurrentSlotAndDay();
  const todayEvs = {};
  for (const e of eventsList || []) {
    if (Number(e.week_day) === Number(cur.day) && e.slot_id && !todayEvs[Number(e.slot_id)]) {
      todayEvs[Number(e.slot_id)] = e;
    }
  }
  const curEv = todayEvs[cur.slot];
  const curSlotObj = STATE.slots.find((s) => Number(s.id) === Number(cur.slot)) || { start_time: "09:00", end_time: "10:20" };

  if (curEv) {
    return `<div class="radar-banner busy">${t.radarBusyNow(cur.slot, curSlotObj.end_time, curEv.room_number || "?", curEv.title || "—")}</div>`;
  }

  for (const s of STATE.slots) {
    const sid = Number(s.id);
    if (sid > cur.slot && todayEvs[sid]) {
      const nxt = todayEvs[sid];
      return `<div class="radar-banner free">${t.radarFreeNext(sid, s.start_time, nxt.room_number || "?", nxt.title || "—")}</div>`;
    }
  }

  return `<div class="radar-banner free">${t.radarDoneToday}</div>`;
}

let _modalSlotCache = {};

function openClassDetailBySlot(slotKey) {
  const payload = _modalSlotCache[slotKey];
  if (!payload) return;
  openClassDetailModal(payload.ev, payload.slot, payload.roomName);
}

function openClassDetailModal(ev, slotObj, fallbackRoom = "") {
  haptic("medium");
  const isRu = STATE.lang === "ru";
  const isEn = STATE.lang === "en";
  const title = toNewUz(ev.title || ev.t || ev.lesson_name || ev.ln || "—");
  const topic = toNewUz(ev.lesson_name || ev.ln || "");
  const studyType = ev.study_type || ev.st || "";
  const roomName = ev.room_number || ev.r || fallbackRoom || "";
  const instructor = toNewUz(ev.instructor || ev.i || "");
  const groups = ev.groups || ev.grp || ev.g || "";
  const stream = toNewUz(ev.speciality_names || ev.sp || "");
  const code = ev.code || ev.c || "";
  const timeStr = slotObj ? `${slotObj.start_time} – ${slotObj.end_time}` : "";
  const pairNum = slotObj ? slotObj.id : (ev.slot_id || ev.s || "");

  const badges = [];
  if (pairNum) {
    badges.push(`<span class="badge" style="background:rgba(56,189,248,0.2);color:#38bdf8;">⏰ ${pairNum}-${isRu ? "я пара" : (isEn ? "pair" : "juftlik")} (${timeStr})</span>`);
  }
  if (studyType) {
    const isMid = String(studyType).toUpperCase() === "MIDTERM";
    badges.push(`<span class="badge" style="background:${isMid ? "rgba(244,63,94,0.22)" : "rgba(16,185,129,0.2)"};color:${isMid ? "#fb7185" : "#34d399"};">${studyType}</span>`);
  }
  if (code) {
    badges.push(`<span class="badge" style="background:rgba(139,92,246,0.2);color:#c4b5fd;">#${code}</span>`);
  }
  document.getElementById("cdBadgeRow").innerHTML = badges.join("");
  document.getElementById("cdTitle").textContent = title;

  const topicEl = document.getElementById("cdTopic");
  if (topic && topic !== title) {
    topicEl.textContent = `📖 ${topic}`;
    topicEl.style.display = "block";
  } else {
    topicEl.style.display = "none";
  }

  const matchedRoom = roomName
    ? STATE.rooms.find((r) => String(r.name || "").toLowerCase() === String(roomName).toLowerCase())
    : null;
  const matchedTeacher = instructor
    ? STATE.teachers.find((tr) => String(tr.full_name || tr.name || "").toLowerCase().includes(instructor.toLowerCase().split(" ")[0]))
    : null;

  const rows = [];
  if (roomName) {
    const rSpecs = matchedRoom ? ` · ${matchedRoom.floor || "?"} ${isRu ? "эт." : "qavat"} · ${matchedRoom.capacity || 30} ${isRu ? "мест" : "õrin"}` : "";
    rows.push(`<div class="panel" style="margin:0;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;"><div><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;">${isRu ? "АУДИТОРИЯ" : "AUDITORIYA"}</div><div style="font-size:13.5px;font-weight:800;margin-top:2px;">🚪 ${roomName}${rSpecs}</div></div>${matchedRoom ? `<button class="btn-sm" onclick="closeClassDetailModal();openRoomModal('${matchedRoom.id}')">${isRu ? "Открыть →" : "Oçiş →"}</button>` : ""}</div>`);
  }
  if (instructor) {
    rows.push(`<div class="panel" style="margin:0;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;"><div><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;">${isRu ? "ПРЕПОДАВАТЕЛЬ" : "ÕQITUVÇI"}</div><div style="font-size:13.5px;font-weight:800;margin-top:2px;">👨‍🏫 ${instructor}</div></div>${matchedTeacher ? `<button class="btn-sm" onclick="closeClassDetailModal();openPersonModal('TEACHER','${matchedTeacher.id}','${String(matchedTeacher.full_name || instructor).replace(/'/g, "")}')">${isRu ? "Радар →" : "Radar →"}</button>` : ""}</div>`);
  }
  if (groups || stream) {
    rows.push(`<div class="panel" style="margin:0;padding:10px 12px;"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;">${isRu ? "ГРУППЫ / ПОТОК" : "GURUHLAR / OQIM"}</div><div style="font-size:13px;font-weight:700;margin-top:2px;">👥 ${[groups, stream].filter(Boolean).join(" · ")}</div></div>`);
  }
  document.getElementById("cdMetaGrid").innerHTML = rows.join("");

  const actions = [];
  if (matchedRoom) {
    actions.push(`<button class="btn-sm" style="flex:1;padding:9px;" onclick="closeClassDetailModal();openRoomModal('${matchedRoom.id}')">🚪 ${roomName}</button>`);
  }
  actions.push(`<button class="btn-sm" style="flex:1;padding:9px;background:rgba(16,185,129,0.2);border-color:rgba(16,185,129,0.4);color:#6ee7b7;" onclick="closeClassDetailModal();exportScheduleToBot('daily')">📅 ${isRu ? "В календарь (.ics)" : "Kalendarga (.ics)"}</button>`);
  document.getElementById("cdActionsRow").innerHTML = actions.join("");

  // Render HEMIS Attendance (NB) status for this class & date
  const attBox = document.getElementById("cdAttendanceBox");
  if (attBox) {
    renderClassAttendanceCard(title, instructor, slotObj, attBox);
  }

  // Auto-load ONLY the materials matching THIS specific class/topic (not the entire course!)
  const matBox = document.getElementById("cdMoodleMaterialsBox");
  if (matBox) {
    loadClassMoodleMaterials(title, matBox, null, studyType, topic);
  }

  document.getElementById("classDetailBackdrop").classList.add("open");
}

function renderClassAttendanceCard(classTitle, instructor, slotObj, attBox) {
  const isRu = STATE.lang === "ru";
  let hp = null;
  try { hp = JSON.parse(localStorage.getItem("uwed_hemis_profile") || "null"); } catch (_) {}
  const att = hp && hp.attendance;
  attBox.style.display = "block";
  if (!att) {
    attBox.innerHTML = `
      <div class="panel" style="margin:0;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;border-color:rgba(148,163,184,0.28);">
        <div>
          <div style="font-size:11px;font-weight:800;color:var(--text-muted);">📋 ${isRu ? "ПОСЕЩАЕМОСТЬ (HEMIS NB)" : "DAVOMAT (HEMIS NB)"}</div>
          <div style="font-size:12px;color:var(--text-sec);margin-top:2px;">${isRu ? "Войдите в HEMIS, чтобы проверять NB по паре" : "NB holatini ko'rish uchun HEMIS ga kiring"}</div>
        </div>
        <button class="btn-sm" onclick="closeClassDetailModal();switchTab('gpa');toggleHemisImportBox()">🏛 HEMIS</button>
      </div>`;
    return;
  }

  const selDate =
    (STATE.modalContext && STATE.modalContext.selectedDateStr) ||
    STATE.profCalDate ||
    getTashkentNow().toISOString().slice(0, 10);
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\u0400-\u04ff]+/g, " ").trim();
  const qWords = norm(classTitle).split(/\s+/).filter((w) => w.length >= 4);
  const tLast = norm(instructor).split(/\s+/)[0] || "";
  const records = Array.isArray(att.records) ? att.records : [];

  const subjRecs = records.filter((r) => {
    const sNorm = norm(r.subject);
    const wordHit = qWords.some((w) => sNorm.includes(w));
    const teacherHit = tLast.length >= 4 && norm(r.teacher).includes(tLast);
    return wordHit || teacherHit;
  });
  const onDateRec = subjRecs.find((r) => r.date === selDate) || records.find((r) => r.date === selDate && slotObj && r.time && String(r.time).startsWith(String(slotObj.start_time || "").slice(0, 5)));
  const subjNbHours = subjRecs.reduce((acc, r) => acc + (Number(r.hours) || 2), 0);

  const statusBadge = onDateRec
    ? onDateRec.excused
      ? `<span style="font-size:11.5px;font-weight:800;padding:3px 8px;border-radius:7px;background:rgba(245,158,11,0.18);color:#d97706;">🟡 ${isRu ? `Уважит. NB (${onDateRec.hours}ч)` : `Sababli NB (${onDateRec.hours}s)`}</span>`
      : `<span style="font-size:11.5px;font-weight:800;padding:3px 8px;border-radius:7px;background:rgba(244,63,94,0.18);color:#e11d48;">❌ ${isRu ? `Отмечен NB (${onDateRec.hours}ч)` : `NB qo'yilgan (${onDateRec.hours}s)`}</span>`
    : `<span style="font-size:11.5px;font-weight:800;padding:3px 8px;border-radius:7px;background:rgba(16,185,129,0.16);color:#059669;">✅ ${isRu ? `На ${selDate.slice(5)} NB нет` : `${selDate.slice(5)} kuni NB yo'q`}</span>`;

  const histDates = subjRecs
    .filter((r) => r.date)
    .slice(0, 4)
    .map((r) => `${r.date.slice(5)} (${r.hours}ч)`)
    .join(", ");

  attBox.innerHTML = `
    <div class="panel" style="margin:0;padding:10px 12px;border-color:${onDateRec ? "rgba(244,63,94,0.38)" : "rgba(16,185,129,0.32)"};">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
        <span style="font-size:11px;font-weight:800;color:var(--text-muted);">📋 ${isRu ? "ПОСЕЩАЕМОСТЬ (HEMIS)" : "DAVOMAT (HEMIS)"}</span>
        ${statusBadge}
      </div>
      <div style="font-size:11.5px;color:var(--text-sec);margin-top:5px;">
        ${isRu ? "По предмету" : "Fan bo'yicha"}: <b>${subjNbHours} ${isRu ? "ч. NB" : "soat NB"}</b> · ${isRu ? "Всего за семестр" : "Jami"}: <b>${att.total_hours || 0} ${isRu ? "ч." : "soat"}</b>
        ${histDates ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">📅 NB: ${histDates}</div>` : ""}
      </div>
    </div>`;
}

let _classModalFilesCache = [];
function getClassMoodleMap() {
  try { return JSON.parse(localStorage.getItem("uwed_class_moodle_map") || "{}") || {}; } catch (_) { return {}; }
}
function bindClassToMoodleCourse(normKey, courseId, classTitle) {
  const map = getClassMoodleMap();
  if (courseId) map[normKey] = Number(courseId);
  else delete map[normKey];
  try { localStorage.setItem("uwed_class_moodle_map", JSON.stringify(map)); } catch (_) {}
  const matBox = document.getElementById("cdMoodleMaterialsBox");
  if (matBox && courseId) loadClassMoodleMaterials(classTitle, matBox, Number(courseId));
}

async function sendAllClassFilesToBot(courseName) {
  if (!_classModalFilesCache.length) return;
  const isRu = STATE.lang === "ru";
  const list = _classModalFilesCache.slice(0, 5);
  showToast(isRu ? `📦 Отправляю ${list.length} файл(ов) в чат бота...` : `📦 ${list.length} ta fayl botga yuborilmoqda...`);
  for (const f of list) {
    await sendMoodleFileToBot(f.fileurl, f.filename, f.title, courseName);
  }
}

let _classModalModsState = null;

function selectClassMoodleSection(secIdx) {
  if (!_classModalModsState) return;
  haptic("light");
  _classModalModsState.selectedSecIdx = secIdx === "" ? -1 : Number(secIdx);
  renderClassMoodleMaterialsList();
}

function openMatchedCourseInMoodle(courseId) {
  closeClassDetailModal();
  switchTab("moodle");
  switchMoodleSubTab("courses");
  if (courseId) {
    setTimeout(() => {
      const bodyEl = document.getElementById(`mdlCourseBody_${courseId}`);
      if (bodyEl && bodyEl.style.display !== "block") {
        toggleMoodleCourseContents(courseId);
      }
      const card = bodyEl && bodyEl.parentElement;
      if (card && card.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 250);
  }
}

function renderClassMoodleMaterialsList() {
  const st = _classModalModsState;
  const matBox = document.getElementById("cdMoodleMaterialsBox");
  if (!st || !matBox) return;
  const isRu = STATE.lang === "ru";
  const { sections, courseId, courseName, coursePickerHtml, selectedSecIdx, matchedAutomatically, studyType } = st;
  const safeCourse = String(courseName || "Moodle").replace(/'/g, "\\'");

  const secSelectorHtml = sections.length > 1
    ? `<select onchange="selectClassMoodleSection(this.value)" style="width:100%;margin-top:6px;padding:6px 8px;border-radius:8px;font-size:11.5px;font-weight:700;border:1px solid var(--border);background:var(--bg-elevated);color:var(--text);">
        <option value="">${isRu ? "📂 Выберите тему / неделю этой пары..." : "📂 Ushbu dars mavzusini tanlang..."}</option>
        ${sections.map((s, idx) => `<option value="${idx}" ${idx === selectedSecIdx ? "selected" : ""}>📂 ${s.name} (${s.mods.length})</option>`).join("")}
      </select>`
    : "";

  const activeSec = selectedSecIdx >= 0 && sections[selectedSecIdx] ? sections[selectedSecIdx] : null;
  let bodyHtml = "";
  _classModalFilesCache = [];

  if (!activeSec) {
    bodyHtml = `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${isRu ? "Точная тема пары не указана в расписании — выберите нужную тему/неделю ниже или откройте весь курс:" : "Dars mavzusi jadvalda ko'rsatilmagan — kerakli mavzuni tanlang yoki to'liq kursni oching:"}</div>${secSelectorHtml}`;
  } else {
    const stUp = String(studyType || "").toUpperCase();
    let modsToShow = activeSec.mods;
    if (stUp.includes("LECT") && activeSec.mods.some((m) => m.cat === "lecture")) {
      modsToShow = activeSec.mods.filter((m) => m.cat === "lecture" || m.cat === "other");
    } else if ((stUp.includes("PRACT") || stUp.includes("SEMIN")) && activeSec.mods.some((m) => m.cat === "seminar")) {
      modsToShow = activeSec.mods.filter((m) => m.cat === "seminar" || m.cat === "assign" || m.cat === "other");
    }
    _classModalFilesCache = modsToShow
      .filter((m) => m.files && m.files[0])
      .map((m) => ({ fileurl: m.files[0].fileurl, filename: m.files[0].filename, title: m.name || m.files[0].filename }));

    const itemsHtml = modsToShow
      .map((m) => {
        const firstFile = m.files && m.files[0];
        const catIcon = m.cat === "lecture" ? "📖" : m.cat === "seminar" ? "🧪" : m.cat === "assign" ? "📝" : "📄";
        const btns = firstFile
          ? `<div style="display:flex;gap:4px;flex-shrink:0;">` +
            `<a href="${firstFile.fileurl}" target="_blank" rel="noopener" style="background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.36);color:#059669;font-size:10.5px;font-weight:800;padding:3px 7px;border-radius:6px;text-decoration:none;">⬇️</a>` +
            `<button onclick="sendMoodleFileToBot('${String(firstFile.fileurl || "").replace(/'/g, "\\'")}','${String(firstFile.filename || "file").replace(/'/g, "\\'")}','${String(m.name || "").replace(/'/g, "\\'")}','${safeCourse}')" style="background:rgba(2,132,199,0.16);border:1px solid rgba(2,132,199,0.38);color:#0284c7;font-size:10.5px;font-weight:800;padding:3px 7px;border-radius:6px;cursor:pointer;">✈️ ${isRu ? "В бот" : "Botga"}</button>` +
            `</div>`
          : m.url
          ? `<a href="${m.url}" target="_blank" rel="noopener" style="font-size:10.5px;font-weight:700;color:#0284c7;text-decoration:none;flex-shrink:0;">Открыть ↗</a>`
          : "";
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:6px 0;border-top:1px solid var(--border);"><span style="font-size:12px;color:var(--text);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${catIcon} ${m.name}</span>${btns}</div>`;
      })
      .join("");

    const sendAllBtn =
      _classModalFilesCache.length >= 2
        ? `<button onclick="sendAllClassFilesToBot('${safeCourse}')" class="btn-sm" style="width:100%;margin-top:6px;padding:7px;background:rgba(2,132,199,0.14);border-color:rgba(2,132,199,0.35);color:#0284c7;font-weight:800;">📦 ${isRu ? `Отправить файлы этой темы (${Math.min(5, _classModalFilesCache.length)}) в бот` : `Mavzu fayllarini (${Math.min(5, _classModalFilesCache.length)}) botga yuborish`}</button>`
        : "";

    bodyHtml =
      `<div style="font-size:11px;font-weight:800;color:#059669;margin-top:4px;margin-bottom:4px;">📂 ${activeSec.name}${matchedAutomatically ? (isRu ? " · совпадение по теме" : " · mavzu bo'yicha") : ""}</div>` +
      itemsHtml +
      sendAllBtn +
      secSelectorHtml;
  }

  matBox.innerHTML = `
    <div class="panel" style="margin:0;padding:10px 12px;border-color:rgba(56,189,248,0.32);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
        <span style="font-size:11.5px;font-weight:800;color:#0284c7;">📚 ${isRu ? "Материалы этой пары" : "Ushbu dars materiallari"}</span>
        <button onclick="openMatchedCourseInMoodle(${courseId})" style="background:none;border:none;color:#059669;font-size:11px;font-weight:800;cursor:pointer;">${isRu ? "Весь курс →" : "To'liq kurs →"}</button>
      </div>
      ${bodyHtml}
      ${coursePickerHtml}
    </div>`;
}

async function loadClassMoodleMaterials(classTitle, matBox, forcedCourseId = null, studyType = "", lessonTopic = "") {
  const isRu = STATE.lang === "ru";
  const mdl = getVerifiedMoodleIdentity();
  const token = (mdl && mdl.token) || localStorage.getItem("uwed_moodle_token") || "";
  if (!token || !mdl || !Array.isArray(mdl.courses) || !mdl.courses.length) {
    matBox.style.display = "block";
    matBox.innerHTML = `
      <div class="panel" style="margin:0;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;border-color:rgba(56,189,248,0.28);">
        <div>
          <div style="font-size:11px;font-weight:800;color:#0284c7;">📚 ${isRu ? "МАТЕРИАЛЫ ПАРЫ (MOODLE)" : "DARS MATERIALLARI (MOODLE)"}</div>
          <div style="font-size:12px;color:var(--text-sec);margin-top:2px;">${isRu ? "Войдите в Moodle, чтобы скачивать лекции этой пары" : "Ma'ruzalarni yuklash uchun Moodle ga kiring"}</div>
        </div>
        <button class="btn-sm" onclick="closeClassDetailModal();switchTab('moodle')">🎓 Moodle</button>
      </div>`;
    return;
  }

  const norm = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9\u0400-\u04ff]+/g, " ")
      .trim();
  const normKey = norm(classTitle);
  const savedMap = getClassMoodleMap();
  let bestCourse = null;

  if (forcedCourseId) {
    bestCourse = mdl.courses.find((c) => Number(c.id) === Number(forcedCourseId)) || null;
  } else if (savedMap[normKey]) {
    bestCourse = mdl.courses.find((c) => Number(c.id) === Number(savedMap[normKey])) || null;
  }

  if (!bestCourse) {
    const qWords = normKey.split(/\s+/).filter((w) => w.length >= 3);
    let bestScore = 0;
    for (const c of mdl.courses) {
      const cNorm = norm(c.name || "");
      let sc = 0;
      for (const w of qWords) {
        if (cNorm.includes(w)) sc += w.length;
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestCourse = c;
      }
    }
    if (bestScore < 4) bestCourse = null;
  }

  const safeNormKey = normKey.replace(/'/g, "\\'");
  const safeTitle = String(classTitle || "").replace(/'/g, "\\'");
  const coursePickerHtml = `
    <select onchange="bindClassToMoodleCourse('${safeNormKey}', this.value, '${safeTitle}')" style="width:100%;margin-top:6px;padding:6px 8px;border-radius:8px;font-size:11.5px;font-weight:600;border:1px solid var(--border);background:var(--bg-elevated);color:var(--text);">
      <option value="">${bestCourse ? (isRu ? `🔄 Курс: ${bestCourse.name}` : `🔄 Kurs: ${bestCourse.name}`) : (isRu ? "🔗 Выберите курс Moodle для этой пары..." : "🔗 Ushbu fan uchun Moodle kursini tanlang...")}</option>
      ${mdl.courses.map((c) => `<option value="${c.id}" ${bestCourse && Number(bestCourse.id) === Number(c.id) ? "selected" : ""}>${c.name}</option>`).join("")}
    </select>`;

  matBox.style.display = "block";
  if (!bestCourse) {
    matBox.innerHTML = `
      <div class="panel" style="margin:0;padding:10px 12px;border-color:rgba(56,189,248,0.32);">
        <div style="font-size:11.5px;font-weight:800;color:#0284c7;">📚 ${isRu ? "Материалы пары (Moodle)" : "Dars materiallari (Moodle)"}</div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">${isRu ? "Выберите курс 1 раз — мы запомним его для этой пары:" : "Kursni 1 marta tanlang — eslab qolamiz:"}</div>
        ${coursePickerHtml}
      </div>`;
    return;
  }

  matBox.innerHTML = `<div class="panel" style="margin:0;padding:10px 12px;border-color:rgba(56,189,248,0.3);"><div style="font-size:11.5px;font-weight:800;color:#0284c7;">📚 ${isRu ? "Материалы пары (Moodle)" : "Dars materiallari (Moodle)"}: ${bestCourse.name}</div><div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">⏳ ${isRu ? "Загрузка файлов..." : "Yuklanmoqda..."}</div></div>`;
  try {
    const res = await fetch("/api/uwed?action=moodle_course_contents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, courseid: bestCourse.id }),
    }).then((r) => r.json());
    const sortedSecs = sortMoodleSections((res && res.sections) || []);
    const catRank = { lecture: 1, seminar: 2, assign: 3, other: 4 };
    const cleanSecs = sortedSecs
      .map((sec) => ({
        id: sec.id,
        name: sec.name || (isRu ? "Раздел" : "Bo'lim"),
        mods: [...(sec.modules || [])]
          .filter((m) => (m.files && m.files.length) || m.url)
          .map((m) => ({ ...m, secName: sec.name, cat: classifyMoodleModule(m, sec.name) }))
          .sort((a, b) => catRank[a.cat] - catRank[b.cat]),
      }))
      .filter((s) => s.mods.length > 0);

    if (!cleanSecs.length) {
      matBox.innerHTML = `<div class="panel" style="margin:0;padding:10px 12px;border-color:rgba(56,189,248,0.25);"><div style="font-size:11.5px;font-weight:800;color:#0284c7;">📚 Moodle: ${bestCourse.name}</div><div style="font-size:11px;color:var(--text-muted);margin-top:3px;">${isRu ? "Файлы в этом курсе пока не добавлены." : "Ushbu kursda fayllar hali qo'shilmagan."}</div>${coursePickerHtml}</div>`;
      return;
    }

    // Match ONLY the specific topic/section for THIS class (never dump the whole semester!)
    let selectedSecIdx = -1;
    let matchedAutomatically = false;
    const topicClean = normSearchStr(lessonTopic || "");
    if (topicClean && topicClean !== normSearchStr(classTitle)) {
      const topicNumMatch = topicClean.match(/\b(\d{1,2})\b/);
      const topicWords = topicClean.split(" ").filter((w) => w.length >= 4);
      let bestIdx = -1;
      let bestSc = 0;
      cleanSecs.forEach((sec, idx) => {
        const secNorm = normSearchStr(`${sec.name} ${sec.mods.map((m) => m.name).join(" ")}`);
        let sc = 0;
        if (topicNumMatch && extractSectionOrderNum(sec.name) === parseInt(topicNumMatch[1], 10)) sc += 12;
        for (const w of topicWords) {
          if (secNorm.includes(w)) sc += w.length;
        }
        if (sc > bestSc) {
          bestSc = sc;
          bestIdx = idx;
        }
      });
      if (bestIdx >= 0 && bestSc >= 6) {
        selectedSecIdx = bestIdx;
        matchedAutomatically = true;
      }
    }
    // If course only has 1 section total, show that 1 section cleanly
    if (selectedSecIdx === -1 && cleanSecs.length === 1) {
      selectedSecIdx = 0;
    }

    _classModalModsState = {
      sections: cleanSecs,
      courseId: bestCourse.id,
      courseName: bestCourse.name,
      coursePickerHtml,
      selectedSecIdx,
      matchedAutomatically,
      studyType,
    };
    renderClassMoodleMaterialsList();
  } catch (_) {
    matBox.style.display = "none";
  }
}

function closeClassDetailModal() {
  const bd = document.getElementById("classDetailBackdrop");
  if (bd) bd.classList.remove("open");
}

function setModalViewMode(mode) {
  haptic("light");
  STATE.modalViewMode = mode === "week" ? "week" : "day";
  const dBtn = document.getElementById("modalModeDay");
  const wBtn = document.getElementById("modalModeWeek");
  const dayChips = document.getElementById("modalDayChips");
  if (dBtn) dBtn.classList.toggle("active", STATE.modalViewMode === "day");
  if (wBtn) wBtn.classList.toggle("active", STATE.modalViewMode === "week");
  if (dayChips) dayChips.style.display = STATE.modalViewMode === "day" ? "flex" : "none";
  renderModalContent();
}

// Classify a schedule event by its study_type / format so exams,
// consultations, clubs and online classes are shown distinctly.
function classKind(ev) {
  if (!ev) return { cls: "", icon: "", label: "", online: false, isExam: false };
  const st = String(ev.study_type || ev.st || "").toUpperCase();
  const lf = String(ev.lesson_format || ev.lf || "").toUpperCase();
  const online = lf === "ONLINE";
  const L = STATE.lang;
  const pick = (ru, uz, en) => (L === "ru" ? ru : L === "en" ? en : uz);
  if (/MIDTERM|FINAL|EXAM/.test(st))
    return { cls: "exam", icon: "📝", label: pick("ЭКЗАМЕН", "IMTIHON", "EXAM"), online, isExam: true };
  if (st === "CONSULTATION")
    return { cls: "consult", icon: "💬", label: pick("Консультация", "Konsultatsiya", "Consultation"), online, isExam: false };
  if (st === "CLUB")
    return { cls: "club", icon: "⭐", label: pick("Клуб", "Klub", "Club"), online, isExam: false };
  if (st === "EVENTS")
    return { cls: "event", icon: "🎉", label: pick("Событие", "Tadbir", "Event"), online, isExam: false };
  return { cls: "", icon: "", label: "", online, isExam: false };
}
// Small HTML badge(s) for an event's kind + online flag.
function kindBadges(ev) {
  const k = classKind(ev);
  let h = "";
  if (k.label) h += `<span class="kbadge kbadge-${k.cls}">${k.icon} ${k.label}</span>`;
  if (k.online) h += `<span class="kbadge kbadge-online">🌐 ${STATE.lang === "ru" ? "онлайн" : "online"}</span>`;
  return h;
}

