/* Direct In-Bot Schedule Export (Daily / Weekly / Monthly — Zero External Links!) */
async function sendScheduleToBot(period = "weekly") {
  haptic("medium");
  const ctx = STATE.modalContext;
  if (!ctx) return exportPinnedProfileIcs(period); // opened from the profile calendar
  const btnId = period === "daily" ? "btnDlDaily" : period === "monthly" ? "btnDlMonthly" : "btnDlWeekly";
  const btnEl = document.getElementById(btnId);
  const origTxt = btnEl ? btnEl.textContent : "";
  if (btnEl) btnEl.textContent = "⏳...";

  let evList = ctx.events || [];
  if (ctx.kind === "ROOM") {
    const rawRoomEvs = ctx.roomEvents || STATE.eventsByRoom[ctx.id] || [];
    evList = rawRoomEvs.map((e) => ({
      week_day: e.d,
      slot_id: e.s,
      title: e.t,
      instructor: e.i,
      code: e.c,
      room_number: ctx.room ? ctx.room.name : "",
    }));
  }

  const done = await exportToBot({ period, title: ctx.title, date: ctx.selectedDateStr || STATE.selectedDateStr, events: evList });
  if (btnEl) btnEl.textContent = origTxt;
  if (done && tg && typeof tg.showAlert === "function") tg.showAlert(done);
  else if (done) showToast(done);
}

/** Send an .ics file to the user's chat. Returns the message to show. */
async function exportToBot({ period, title, date, events }) {
  if (!hasTelegramIdentity()) return T().needTelegram;
  try {
    const res = await api("/api/telemetry", { body: { action: "send_schedule_to_bot", period, title, date, events, lang: STATE.lang } });
    if (!res.success) return T().botCantWrite;
    return res.empty ? T().exportEmpty : T().sentToBotAlert;
  } catch (e) {
    return `⚠️ ${apiErrorText(e)}`;
  }
}

/** Date of a weekday in the week of baseDateStr. Sunday belongs to the week that starts next day. */
function computeDateForWeekday(baseDateStr, targetDay) {
  const dt = new Date(`${baseDateStr || detectCurrentSlotAndDay().date}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + Number(targetDay) - dt.getUTCDay());
  return dt.toISOString().slice(0, 10);
}

function onModalDatePick(dateStr) {
  const ctx = STATE.modalContext;
  if (!dateStr || !ctx) return;
  haptic("light");
  ctx.day = new Date(`${dateStr}T12:00:00Z`).getUTCDay() || 1;
  ctx.selectedDateStr = computeDateForWeekday(dateStr, ctx.day);
  return loadModalEvents();
}

/** Load the week shown in the open window. */
async function loadModalEvents() {
  const ctx = STATE.modalContext;
  if (!ctx) return;
  const week = computeDateForWeekday(ctx.selectedDateStr, 1);
  const onDevice = week === (STATE.snapshotInfo && STATE.snapshotInfo.monday);
  const request = (ctx.request = {}); // a later request makes this one obsolete
  Object.assign(ctx, { note: "", error: "", loading: false });

  if (ctx.kind === "STREAM") {
    if (!onDevice) ctx.note = inLang("Для потока известна только текущая неделя.", "Oqim uçun faqat joriy hafta ma’lum.", "Only the current week is known for a stream.");
    return renderModalContent();
  }
  if (ctx.kind === "ROOM" && onDevice) ctx.roomEvents = null; // shown at once, then refreshed
  else ctx.loading = true;
  renderModalContent();
  const query = `lang=${encodeURIComponent(STATE.lang)}&date=${encodeURIComponent(week)}`;
  let data = null;
  try {
    data = ctx.kind === "ROOM"
      ? await api(`/api/uwed?action=batch_room_events&ids=${encodeURIComponent(ctx.id)}&${query}`)
      : await api(`/api/uwed?action=events&type=${ctx.kind}&id=${encodeURIComponent(ctx.id)}&${query}`);
  } catch (e) {
    ctx.error = apiErrorText(e);
  }
  if (STATE.modalContext !== ctx || ctx.request !== request) return;
  ctx.loading = false;

  if (ctx.kind === "ROOM") {
    if (data && data.events) {
      ctx.roomEvents = data.events[ctx.id] || [];
      if (onDevice && !data.partial) STATE.eventsByRoom[ctx.id] = ctx.roomEvents;
      if (data.partial && !onDevice) ctx.note = otherWeekNote();
    } else if (onDevice) Object.assign(ctx, { error: "", roomEvents: null });
  } else {
    ctx.events = (data && data.data) || [];
    ctx.profile = (data && data.profile) || null;
    if (data && data.stale_week) ctx.note = otherWeekNote();
    if ((!data || data.fallback) && !ctx.events.length && onDevice) {
      ctx.events = groupEventsOnDevice(ctx.id);
      if (ctx.events.length) ctx.error = "";
    }
    if (data && data.fallback && !ctx.events.length) ctx.error = inLang("Сервер расписания не отвечает.", "Jadval serveri javob bermayapti.", "The timetable server does not answer.");
    ctx.live = Boolean(data && !data.fallback && !data.stale);
  }
  renderModalContent();
}

const otherWeekNote = () => inLang(
  "Сервер расписания не отвечает. Показаны занятия другой недели, они могут отличаться.",
  "Jadval serveri javob bermayapti. Boşqa hafta darslari kõrsatilgan, farq qilişi mumkin.",
  "The timetable server does not answer. These are another week’s classes and may differ."
);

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
  loadModalEvents();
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
  inp.placeholder = inLang("Введите ФИО студента...", "Talaba F.I.Sh. ni kiriting...", "Enter the student's full name...");
  inp.value = getStudentAlias(ctx.id) || "";
  bar.style.display = "block";
  setTimeout(() => inp.focus(), 60);
}

function saveInlineStudentRename() {
  const ctx = STATE.modalContext;
  const bar = document.getElementById("modalRenameBar");
  const inp = document.getElementById("modalRenameInput");
  if (!ctx || ctx.kind !== "STUDENT" || !inp) return;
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
  showToast(clean ? (inLang(`✅ Имя сохранено: ${clean}`, `✅ Ism saqlandi: ${clean}`, `✅ Name saved: ${clean}`)) : (inLang("Имя сброшено", "Ism õçirildi", "Name removed")));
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
    renBtn.textContent = alias ? (inLang("✏️ Изм.", "✏️ Tahrir", "✏️ Edit")) : (inLang("✏️ Имя", "✏️ Ism", "✏️ Name"));
  }
  addToSearchHistory({
    kind: type,
    id,
    title: displayTitle,
    sub: type === "TEACHER" ? (inLang("Преподаватель", "Õqituvçi", "Teacher")) : (inLang("Студент", "Talaba", "Student")),
  });
  const dp = document.getElementById("modalDatePicker");
  if (dp) dp.value = dateForDay;
  document.getElementById("detailModal").classList.add("open");
  const ctx = STATE.modalContext;
  await loadModalEvents();
  if (STATE.modalContext !== ctx) return; // another window was opened meanwhile
  const evList = ctx.events || [];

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
  const count = ctx.live ? t.liveLoaded(evList.length) : inLang(`Занятий на неделе: ${evList.length}`, `Haftalik darslar: ${evList.length}`, `Classes this week: ${evList.length}`);
  document.getElementById("modalSubtitle").textContent = ctx.error || [extraMeta, count].filter(Boolean).join(" · ");
  if (ctx.resolvedGroup) renderModalContent();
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
    badges.push(`<span class="badge" style="background:rgba(56,189,248,0.2);color:#38bdf8;">⏰ ${esc(pairNum)}-${isRu ? "я пара" : (isEn ? "pair" : "juftlik")} (${timeStr})</span>`);
  }
  if (studyType) {
    const isMid = String(studyType).toUpperCase() === "MIDTERM";
    badges.push(`<span class="badge" style="background:${isMid ? "rgba(244,63,94,0.22)" : "rgba(16,185,129,0.2)"};color:${isMid ? "#fb7185" : "#34d399"};">${esc(studyType)}</span>`);
  }
  if (code) {
    badges.push(`<span class="badge" style="background:rgba(139,92,246,0.2);color:#c4b5fd;">#${esc(code)}</span>`);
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
    const rSpecs = matchedRoom ? ` · ${matchedRoom.floor || "?"} ${inLang("эт.", "qavat", "fl.")} · ${matchedRoom.capacity || 30} ${inLang("мест", "õrin", "seats")}` : "";
    rows.push(`<div class="panel" style="margin:0;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;"><div><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;">${inLang("АУДИТОРИЯ", "AUDITORIYA", "ROOM")}</div><div style="font-size:13.5px;font-weight:800;margin-top:2px;">🚪 ${esc(roomName)}${esc(rSpecs)}</div></div>${matchedRoom ? `<button class="btn-sm" onclick="closeClassDetailModal();openRoomModal(${jsArg(matchedRoom.id)})">${inLang("Открыть →", "Oçiş →", "Open →")}</button>` : ""}</div>`);
  }
  if (instructor) {
    rows.push(`<div class="panel" style="margin:0;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;"><div><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;">${inLang("ПРЕПОДАВАТЕЛЬ", "ÕQITUVÇI", "TEACHER")}</div><div style="font-size:13.5px;font-weight:800;margin-top:2px;">👨‍🏫 ${esc(instructor)}</div></div>${matchedTeacher ? `<button class="btn-sm" onclick="closeClassDetailModal();openPersonModal('TEACHER',${jsArg(matchedTeacher.id)},${jsArg(String(matchedTeacher.full_name || instructor).replace(/'/g, ""))})">${inLang("Радар →", "Radar →", "Radar →")}</button>` : ""}</div>`);
  }
  if (groups || stream) {
    rows.push(`<div class="panel" style="margin:0;padding:10px 12px;"><div style="font-size:10.5px;color:var(--text-muted);font-weight:700;">${inLang("ГРУППЫ / ПОТОК", "GURUHLAR / OQIM", "GROUPS / STREAM")}</div><div style="font-size:13px;font-weight:700;margin-top:2px;">👥 ${esc([groups, stream].filter(Boolean).join(" · "))}</div></div>`);
  }
  document.getElementById("cdMetaGrid").innerHTML = rows.join("");

  const actions = [];
  if (matchedRoom) {
    actions.push(`<button class="btn-sm" style="flex:1;padding:9px;" onclick="closeClassDetailModal();openRoomModal(${jsArg(matchedRoom.id)})">🚪 ${esc(roomName)}</button>`);
  }
  actions.push(`<button class="btn-sm" style="flex:1;padding:9px;background:rgba(16,185,129,0.2);border-color:rgba(16,185,129,0.4);color:#6ee7b7;" onclick="closeClassDetailModal();sendScheduleToBot('daily')">📅 ${inLang("В календарь (.ics)", "Kalendarga (.ics)", "Add to calendar (.ics)")}</button>`);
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
  let hp = null;
  try { hp = JSON.parse(localStorage.getItem("uwed_hemis_profile") || "null"); } catch (_) {}
  const att = hp && hp.attendance;
  attBox.style.display = "block";
  if (!att) {
    attBox.innerHTML = `
      <div class="panel" style="margin:0;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;border-color:rgba(148,163,184,0.28);">
        <div>
          <div style="font-size:11px;font-weight:800;color:var(--text-muted);">📋 ${inLang("ПОСЕЩАЕМОСТЬ (HEMIS NB)", "DAVOMAT (HEMIS NB)", "ATTENDANCE (HEMIS NB)")}</div>
          <div style="font-size:12px;color:var(--text-sec);margin-top:2px;">${inLang("Войдите в HEMIS, чтобы проверять NB по паре", "NB holatini kõriş uçun HEMIS ga kiring", "Sign in to HEMIS to check attendance for this class")}</div>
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
      ? `<span style="font-size:11.5px;font-weight:800;padding:3px 8px;border-radius:7px;background:rgba(245,158,11,0.18);color:#d97706;">🟡 ${esc(inLang(`Уважит. NB (${onDateRec.hours}ч)`, `Sababli NB (${onDateRec.hours}s)`, `Excused NB (${onDateRec.hours}h)`))}</span>`
      : `<span style="font-size:11.5px;font-weight:800;padding:3px 8px;border-radius:7px;background:rgba(244,63,94,0.18);color:#e11d48;">❌ ${esc(inLang(`Отмечен NB (${onDateRec.hours}ч)`, `NB qõyilgan (${onDateRec.hours}s)`, `Marked NB (${onDateRec.hours}h)`))}</span>`
    : `<span style="font-size:11.5px;font-weight:800;padding:3px 8px;border-radius:7px;background:rgba(16,185,129,0.16);color:#059669;">✅ ${esc(inLang(`На ${selDate.slice(5)} NB нет`, `${selDate.slice(5)} kuni NB yõq`, `No NB on ${selDate.slice(5)}`))}</span>`;

  const histDates = subjRecs
    .filter((r) => r.date)
    .slice(0, 4)
    .map((r) => esc(`${r.date.slice(5)} (${r.hours}${inLang("ч", "s", "h")})`))
    .join(", ");

  attBox.innerHTML = `
    <div class="panel" style="margin:0;padding:10px 12px;border-color:${onDateRec ? "rgba(244,63,94,0.38)" : "rgba(16,185,129,0.32)"};">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
        <span style="font-size:11px;font-weight:800;color:var(--text-muted);">📋 ${inLang("ПОСЕЩАЕМОСТЬ (HEMIS)", "DAVOMAT (HEMIS)", "ATTENDANCE (HEMIS)")}</span>
        ${statusBadge}
      </div>
      <div style="font-size:11.5px;color:var(--text-sec);margin-top:5px;">
        ${inLang("По предмету", "Fan bõyiça", "This subject")}: <b>${esc(subjNbHours)} ${inLang("ч. NB", "soat NB", "h NB")}</b> · ${inLang("Всего за семестр", "Jami", "Whole semester")}: <b>${esc(att.total_hours || 0)} ${inLang("ч.", "soat", "h")}</b>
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
  const list = _classModalFilesCache.slice(0, 5);
  showToast(inLang(`📦 Отправляю ${list.length} файл(ов) в чат бота...`, `📦 ${list.length} ta fayl botga yuborilmoqda...`, `📦 Sending ${list.length} file(s) to the bot chat...`));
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
  const { sections, courseId, courseName, coursePickerHtml, selectedSecIdx, matchedAutomatically, studyType } = st;
  const safeCourse = String(courseName || "Moodle");

  const secSelectorHtml = sections.length > 1
    ? `<select onchange="selectClassMoodleSection(this.value)" style="width:100%;margin-top:6px;padding:6px 8px;border-radius:8px;font-size:11.5px;font-weight:700;border:1px solid var(--border);background:var(--bg-elevated);color:var(--text);">
        <option value="">${inLang("📂 Выберите тему / неделю этой пары...", "📂 Uşbu dars mavzusini tanlang...", "📂 Choose the topic / week of this class...")}</option>
        ${sections.map((s, idx) => `<option value="${idx}" ${idx === selectedSecIdx ? "selected" : ""}>📂 ${esc(s.name)} (${esc(s.mods.length)})</option>`).join("")}
      </select>`
    : "";

  const activeSec = selectedSecIdx >= 0 && sections[selectedSecIdx] ? sections[selectedSecIdx] : null;
  let bodyHtml = "";
  _classModalFilesCache = [];

  if (!activeSec) {
    bodyHtml = `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${inLang("Точная тема пары не указана в расписании — выберите нужную тему/неделю ниже или откройте весь курс:", "Dars mavzusi jadvalda kõrsatilmagan — kerakli mavzuni tanlang yoki tõliq kursni oçing:", "The timetable does not name the topic. Choose the topic or week below, or open the whole course:")}</div>${secSelectorHtml}`;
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
            `<a href="${safeHref(firstFile.fileurl)}" target="_blank" rel="noopener" style="background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.36);color:#059669;font-size:10.5px;font-weight:800;padding:3px 7px;border-radius:6px;text-decoration:none;">⬇️</a>` +
            `<button onclick="sendMoodleFileToBot(${jsArg(String(firstFile.fileurl || ""))},${jsArg(String(firstFile.filename || "file"))},${jsArg(String(m.name || ""))},${jsArg(safeCourse)})" style="background:rgba(2,132,199,0.16);border:1px solid rgba(2,132,199,0.38);color:#0284c7;font-size:10.5px;font-weight:800;padding:3px 7px;border-radius:6px;cursor:pointer;">✈️ ${inLang("В бот", "Botga", "To bot")}</button>` +
            `</div>`
          : m.url
          ? `<a href="${safeHref(m.url)}" target="_blank" rel="noopener" style="font-size:10.5px;font-weight:700;color:#0284c7;text-decoration:none;flex-shrink:0;">${inLang("Открыть", "Oçiş", "Open")} ↗</a>`
          : "";
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:6px 0;border-top:1px solid var(--border);"><span style="font-size:12px;color:var(--text);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${catIcon} ${esc(m.name)}</span>${btns}</div>`;
      })
      .join("");

    const sendAllBtn =
      _classModalFilesCache.length >= 2
        ? `<button onclick="sendAllClassFilesToBot(${jsArg(safeCourse)})" class="btn-sm" style="width:100%;margin-top:6px;padding:7px;background:rgba(2,132,199,0.14);border-color:rgba(2,132,199,0.35);color:#0284c7;font-weight:800;">📦 ${esc(inLang(`Отправить файлы этой темы (${Math.min(5, _classModalFilesCache.length)}) в бот`, `Mavzu fayllarini (${Math.min(5, _classModalFilesCache.length)}) botga yuboriş`, `Send this topic's files (${Math.min(5, _classModalFilesCache.length)}) to the bot`))}</button>`
        : "";

    bodyHtml =
      `<div style="font-size:11px;font-weight:800;color:#059669;margin-top:4px;margin-bottom:4px;">📂 ${esc(activeSec.name)}${matchedAutomatically ? (inLang(" · совпадение по теме", " · mavzu bõyiça", " · matched by topic")) : ""}</div>` +
      itemsHtml +
      sendAllBtn +
      secSelectorHtml;
  }

  matBox.innerHTML = `
    <div class="panel" style="margin:0;padding:10px 12px;border-color:rgba(56,189,248,0.32);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
        <span style="font-size:11.5px;font-weight:800;color:#0284c7;">📚 ${inLang("Материалы этой пары", "Uşbu dars materiallari", "Materials for this class")}</span>
        <button onclick="openMatchedCourseInMoodle(${Number(courseId)})" style="background:none;border:none;color:#059669;font-size:11px;font-weight:800;cursor:pointer;">${inLang("Весь курс →", "Tõliq kurs →", "Whole course →")}</button>
      </div>
      ${bodyHtml}
      ${coursePickerHtml}
    </div>`;
}

async function loadClassMoodleMaterials(classTitle, matBox, forcedCourseId = null, studyType = "", lessonTopic = "") {
  const mdl = getVerifiedMoodleIdentity();
  const token = (mdl && mdl.token) || localStorage.getItem("uwed_moodle_token") || "";
  if (!token || !mdl || !Array.isArray(mdl.courses) || !mdl.courses.length) {
    matBox.style.display = "block";
    matBox.innerHTML = `
      <div class="panel" style="margin:0;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;border-color:rgba(56,189,248,0.28);">
        <div>
          <div style="font-size:11px;font-weight:800;color:#0284c7;">📚 ${inLang("МАТЕРИАЛЫ ПАРЫ (MOODLE)", "DARS MATERIALLARI (MOODLE)", "CLASS MATERIALS (MOODLE)")}</div>
          <div style="font-size:12px;color:var(--text-sec);margin-top:2px;">${inLang("Войдите в Moodle, чтобы скачивать лекции этой пары", "Ma'ruzalarni yuklaş uçun Moodle ga kiring", "Sign in to Moodle to download lectures for this class")}</div>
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

  const safeNormKey = normKey;
  const safeTitle = String(classTitle || "");
  const coursePickerHtml = `
    <select onchange="bindClassToMoodleCourse(${jsArg(safeNormKey)}, this.value, ${jsArg(safeTitle)})" style="width:100%;margin-top:6px;padding:6px 8px;border-radius:8px;font-size:11.5px;font-weight:600;border:1px solid var(--border);background:var(--bg-elevated);color:var(--text);">
      <option value="">${esc(bestCourse ? (inLang(`🔄 Курс: ${bestCourse.name}`, `🔄 Kurs: ${bestCourse.name}`, `🔄 Course: ${bestCourse.name}`)) : (inLang("🔗 Выберите курс Moodle для этой пары...", "🔗 Uşbu fan uçun Moodle kursini tanlang...", "🔗 Choose the Moodle course for this class...")))}</option>
      ${mdl.courses.map((c) => `<option value="${esc(c.id)}" ${bestCourse && Number(bestCourse.id) === Number(c.id) ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
    </select>`;

  matBox.style.display = "block";
  if (!bestCourse) {
    matBox.innerHTML = `
      <div class="panel" style="margin:0;padding:10px 12px;border-color:rgba(56,189,248,0.32);">
        <div style="font-size:11.5px;font-weight:800;color:#0284c7;">📚 ${inLang("Материалы пары (Moodle)", "Dars materiallari (Moodle)", "Class materials (Moodle)")}</div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">${inLang("Выберите курс 1 раз — мы запомним его для этой пары:", "Kursni 1 marta tanlang — eslab qolamiz:", "Choose the course once and we will remember it:")}</div>
        ${coursePickerHtml}
      </div>`;
    return;
  }

  matBox.innerHTML = `<div class="panel" style="margin:0;padding:10px 12px;border-color:rgba(56,189,248,0.3);"><div style="font-size:11.5px;font-weight:800;color:#0284c7;">📚 ${inLang("Материалы пары (Moodle)", "Dars materiallari (Moodle)", "Class materials (Moodle)")}: ${esc(bestCourse.name)}</div><div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">⏳ ${inLang("Загрузка файлов...", "Yuklanmoqda...", "Loading files...")}</div></div>`;
  try {
    const res = await api("/api/uwed?action=moodle_course_contents", { body: { token, courseid: bestCourse.id } });
    const sortedSecs = sortMoodleSections((res && res.sections) || []);
    const catRank = { lecture: 1, seminar: 2, assign: 3, other: 4 };
    const cleanSecs = sortedSecs
      .map((sec) => ({
        id: sec.id,
        name: sec.name || (inLang("Раздел", "Bõlim", "Section")),
        mods: [...(sec.modules || [])]
          .filter((m) => (m.files && m.files.length) || m.url)
          .map((m) => ({ ...m, secName: sec.name, cat: classifyMoodleModule(m, sec.name) }))
          .sort((a, b) => catRank[a.cat] - catRank[b.cat]),
      }))
      .filter((s) => s.mods.length > 0);

    if (!cleanSecs.length) {
      matBox.innerHTML = `<div class="panel" style="margin:0;padding:10px 12px;border-color:rgba(56,189,248,0.25);"><div style="font-size:11.5px;font-weight:800;color:#0284c7;">📚 Moodle: ${esc(bestCourse.name)}</div><div style="font-size:11px;color:var(--text-muted);margin-top:3px;">${inLang("Файлы в этом курсе пока не добавлены.", "Uşbu kursda fayllar hali qõşilmagan.", "This course has no files yet.")}</div>${coursePickerHtml}</div>`;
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
  if (k.label) h += `<span class="kbadge kbadge-${esc(k.cls)}">${esc(k.icon)} ${esc(k.label)}</span>`;
  if (k.online) h += `<span class="kbadge kbadge-online">🌐 ${inLang("онлайн", "online", "online")}</span>`;
  return h;
}

