function resetToNow() {
  haptic("medium");
  const cur = detectCurrentSlotAndDay();
  STATE.day = cur.day;
  STATE.selectedDateStr = cur.date;
  STATE.slot = cur.slot;
  document.getElementById("clockStatus").textContent = cur.label;
  renderDayAndSlotChips();
  renderRoomsTab();
  if (STATE.tab === "map") renderMapTab();
}

function renderFloorPills() {
  const t = T();
  const floors = BLOCK_FLOORS[STATE.building] || [];
  let html = `<div class="pill pill-sm ${STATE.floor === null ? "active" : ""}" onclick="selectFloor(null)">${t.allFloors}</div>`;
  for (const f of floors) {
    const act = STATE.floor === f ? "active" : "";
    const fRooms = STATE.rooms.filter(
      (r) => r.building === STATE.building && Number(r.floor) === Number(f) && (STATE.includeOffices || isTeachingRoom(r))
    );
    let fFree = 0;
    for (const r of fRooms) {
      const dayMap = getRoomDayEvents(r.id, STATE.day);
      const rep = STATE.roomReports[r.name];
      const isCrowdBusy = rep && (rep.status === "busy_students" || rep.status === "locked");
      if (!dayMap[STATE.slot] && !isCrowdBusy) fFree++;
    }
    const badge = fRooms.length ? ` <span style="opacity:0.85;font-size:10.5px;">🟢${fFree}</span>` : "";
    html += `<div class="pill pill-sm ${act}" onclick="selectFloor(${f})">${f}${t.floorSuffix}${badge}</div>`;
  }
  document.getElementById("floorChips").innerHTML = html;
}

function toggleRoomsViewMode() {
  haptic("light");
  STATE.roomsViewMode = STATE.roomsViewMode === "floors" ? "grid" : "floors";
  renderRoomsTab();
}

function selectBuilding(b) {
  haptic("light");
  STATE.building = b;
  STATE.floor = null;
  const codes = ["ALL", "A", "B", "D"];
  document.querySelectorAll("#buildingChips .pill").forEach((el, idx) => {
    el.classList.toggle("active", codes[idx] === b);
  });

  const flWrap = document.getElementById("floorFilterWrap");
  if (b === "ALL") {
    flWrap.style.display = "none";
  } else {
    flWrap.style.display = "block";
    renderFloorPills();
  }
  renderRoomsTab();
  trackEvent("select_block", b);
}

function selectFloor(fl) {
  haptic("light");
  STATE.floor = fl;
  renderFloorPills();
  renderRoomsTab();
  if (fl !== null) {
    trackEvent("select_floor", `${STATE.building}-${fl}`);
    refreshCurrentFloorLive();
  }
}

function selectDay(d) {
  haptic("light");
  STATE.day = d;
  renderDayAndSlotChips();
  renderRoomsTab();
  renderOverlapOutput();
  if (STATE.tab === "map") renderMapTab();
}

function selectSlot(s) {
  haptic("light");
  STATE.slot = s;
  renderDayAndSlotChips();
  renderRoomsTab();
  if (STATE.tab === "map") renderMapTab();
}

function setRoomMode(mode) {
  haptic("light");
  STATE.onlyFree = mode === "free";
  document.getElementById("fltFreeOnly").classList.toggle("active", STATE.onlyFree);
  document.getElementById("fltAllRooms").classList.toggle("active", !STATE.onlyFree);
  renderRoomsTab();
}

function toggleOffices() {
  haptic("light");
  STATE.includeOffices = !STATE.includeOffices;
  document.getElementById("teachingFilterToggle").textContent = STATE.includeOffices
    ? T().withOffices
    : T().onlyTeaching;
  renderRoomsTab();
}

function renderDayAndSlotChips() {
  const t = T();
  let dayHtml = "";
  for (let d = 1; d <= 6; d++) {
    const act = STATE.day === d ? "active" : "";
    dayHtml += `<div class="pill pill-sm ${act}" onclick="selectDay(${d})">${t.daysShort[d]}</div>`;
  }
  document.getElementById("dayChips").innerHTML = dayHtml;
  document.getElementById("mapDayChips").innerHTML = dayHtml;
  document.getElementById("ovDayChips").innerHTML = dayHtml;

  let slotHtml = "";
  for (const s of STATE.slots.slice(0, 8)) {
    const sid = Number(s.id);
    const act = STATE.slot === sid ? "active" : "";
    slotHtml += `<div class="pill pill-sm ${act}" onclick="selectSlot(${sid})">${t.pairShort(sid, s.start_time)}</div>`;
  }
  document.getElementById("slotChips").innerHTML = slotHtml;
  document.getElementById("mapSlotChips").innerHTML = slotHtml;
}

function isTeachingRoom(r) {
  if (!r) return false;
  const rType = r.type || r.room_type || "";
  if (rType === "OFFICE" || rType === "UNIMPORTANT" || rType === "SPORT_CENTER") return false;
  return CLASSROOM_TYPES.has(rType);
}

// Fetch this week's exams / special sessions and overlay them onto
// STATE.eventsByRoom. The base snapshot stores the recurring class for a
// slot, not the week's exam override, and a room free in the base schedule
// may still hold an exam — so without this a room with an exam counts as
// free. An exam/special OVERRIDES whatever base event sits on its slot.
async function overlaySpecialsIntoRooms() {
  let items = [];
  try {
    const res = await apiJson(`/api/uwed?action=specials&lang=${encodeURIComponent(STATE.lang)}`);
    items = res && Array.isArray(res.items) ? res.items : [];
  } catch (_) { return; }
  if (!items.length) return;
  let changed = 0;
  for (const it of items) {
    const rid = it.rid;
    if (!rid || it.d == null || it.s == null) continue;
    if (!Array.isArray(STATE.eventsByRoom[rid])) STATE.eventsByRoom[rid] = [];
    const list = STATE.eventsByRoom[rid];
    const ev = {
      d: it.d, s: it.s, t: it.t, i: it.i, r: it.r,
      g: it.g, st: it.st, ty: it.ty, ln: it.ln, lf: it.lf, _special: true,
    };
    const idx = list.findIndex((e) => Number(e.d) === Number(it.d) && Number(e.s) === Number(it.s));
    if (idx >= 0) list[idx] = ev; else list.push(ev);
    changed++;
  }
  STATE.specialsOverlaid = true;
  if (changed) {
    safely("renderHomeDashboard", renderHomeDashboard);
    safely("renderRoomsTab", renderRoomsTab);
  }
}

/** Optional data: null instead of an exception. */
function apiJson(url) {
  return api(url).catch((e) => {
    console.warn("not loaded:", url, e.code || e.message);
    return null;
  });
}

function getRoomDayEvents(roomId, day, list = STATE.eventsByRoom[roomId] || []) {
  const map = {};
  for (const ev of list) {
    if (Number(ev.d) === Number(day)) map[Number(ev.s)] = ev;
  }
  return map;
}

function getFreeInfo(roomId, day, curSlot) {
  const t = T();
  const dayMap = getRoomDayEvents(roomId, day);
  for (const s of STATE.slots) {
    const sid = Number(s.id);
    if (sid > curSlot && dayMap[sid]) {
      const diff = sid - curSlot;
      return { score: diff, isFullRest: false, text: t.freeUntil(s.start_time, diff) };
    }
  }
  const isAllDay = Object.keys(dayMap).length === 0;
  return { score: 99, isFullRest: true, text: isAllDay ? t.freeAllDay : t.freeEndDay };
}

function getFilteredRoomsForState() {
  const t = T();
  const q = (document.getElementById("roomSearchInput").value || "").trim().toUpperCase();
  let pool = STATE.rooms.filter((r) => {
    if (STATE.building !== "ALL" && r.building !== STATE.building) return false;
    if (STATE.floor !== null && Number(r.floor) !== Number(STATE.floor)) return false;
    return true;
  });

  let candidates = pool.filter((r) => STATE.includeOffices || isTeachingRoom(r));
  if (candidates.length === 0 && pool.length > 0) candidates = pool;

  if (q) {
    candidates = candidates.filter((r) => {
      const rName = (r.name || r.room_name || "").toUpperCase();
      const rNum = (r.number || r.room_number || "").toUpperCase();
      const rType = r.type || r.room_type || "";
      const typeStr = (t.types[rType] || rType || "").toUpperCase();
      return (
        rName.includes(q) ||
        rNum.includes(q) ||
        typeStr.includes(q)
      );
    });
  }
  return candidates;
}

const CROWD_STATUSES = { open: ["crowd-open", "crowdOpen"], busy_students: ["crowd-busy", "crowdBusy"], locked: ["crowd-locked", "crowdLocked"] };

function formatCrowdTagHtml(rName, withAge = false) {
  const rep = STATE.roomReports[rName];
  const kind = rep && CROWD_STATUSES[rep.status];
  if (!kind || (rep.expires_at && rep.expires_at < Date.now())) return "";
  const age = withAge ? ` · ${T().crowdAge(Math.max(0, Math.round((Date.now() - rep.updated_ms) / 60000)), rep.confirmations || 1)}` : "";
  return `<div class="crowd-tag ${kind[0]}">${T()[kind[1]]}${age}</div>`;
}

function toggleRoomTypeFilter(typeCode) {
  haptic("light");
  STATE.roomTypeFilter = STATE.roomTypeFilter === typeCode ? null : typeCode;
  const mapIds = {
    ALL_DAY: "fltAllDayFree",
    COMPUTER: "fltTypeComp",
    LANGUAGE_LAB: "fltTypeLang",
    LECTURE: "fltTypeLect",
  };
  for (const [code, elId] of Object.entries(mapIds)) {
    const el = document.getElementById(elId);
    if (el) el.classList.toggle("active", STATE.roomTypeFilter === code);
  }
  renderRoomsTab();
}

function renderRoomsTab() {
  document.getElementById("btnRoomsViewMode").textContent = STATE.roomsViewMode === "floors"
    ? inLang("🗂 Карточки", "🗂 Kartalar", "🗂 Cards")
    : inLang("🏢 По этажам", "🏢 Qavatlar", "🏢 By floor");
  const t = T();
  const candidates = getFilteredRoomsForState();
  const freeItems = [];
  const busyItems = [];

  for (const r of candidates) {
    if (STATE.roomTypeFilter && STATE.roomTypeFilter !== "ALL_DAY" && r.type !== STATE.roomTypeFilter) {
      continue;
    }
    const dayMap = getRoomDayEvents(r.id, STATE.day);
    const busyEv = dayMap[STATE.slot];
    const rep = STATE.roomReports[r.name];
    const isLockedOrBusyCrowd = rep && (rep.status === "locked" || rep.status === "busy_students");

    if (busyEv) {
      if (!STATE.onlyFree && STATE.roomTypeFilter !== "ALL_DAY") {
        busyItems.push({ r, isFree: false, ev: busyEv, score: -1 });
      }
    } else {
      const info = getFreeInfo(r.id, STATE.day, STATE.slot);
      const isBest = info.isFullRest && !isLockedOrBusyCrowd;
      if (STATE.roomTypeFilter === "ALL_DAY" && !isBest) continue;
      const adjScore = isLockedOrBusyCrowd ? 0 : info.score;
      freeItems.push({
        r,
        isFree: true,
        until: info.text,
        score: adjScore,
        isBest,
      });
    }
  }

  freeItems.sort((a, b) => b.score - a.score || (a.r.name || a.r.room_name || "").localeCompare(b.r.name || b.r.room_name || ""));
  const items = [...freeItems, ...busyItems];

  // Update Live Summary Bar (easier & faster empty room discovery!)
  const sumTxt = document.getElementById("roomsSummaryText");
  const bestTag = document.getElementById("roomsBestPickTag");
  if (sumTxt) {
    const totalCnt = freeItems.length + busyItems.length;
    sumTxt.textContent = inLang(`🟢 Свободно: ${freeItems.length}${STATE.onlyFree ? "" : ` из ${totalCnt}`} · ${STATE.slot}-я пара`, `🟢 Bõş: ${freeItems.length}${STATE.onlyFree ? "" : ` / ${totalCnt}`} · ${STATE.slot}-juftlik`, `🟢 Free: ${freeItems.length}${STATE.onlyFree ? "" : ` of ${totalCnt}`} · slot ${STATE.slot}`);
  }
  if (bestTag) {
    const topPick = freeItems.find((x) => x.isBest) || freeItems[0];
    bestTag.textContent = topPick
      ? (inLang(`🔥 Лучшая: ${topPick.r.name}`, `🔥 Eng yaxşi: ${topPick.r.name}`, `🔥 Best: ${topPick.r.name}`))
      : "";
  }

  const grid = document.getElementById("roomsGrid");
  if (STATE.building !== "ALL") {
    safely("renderFloorPills", renderFloorPills);
  }
  if (items.length === 0) {
    grid.innerHTML = `<div class="empty-msg" style="grid-column: 1 / -1;">${t.noRoomsMatch}</div>`;
    return;
  }

  // Floor-grouped compact view ("🏢 По этажам")
  if (STATE.roomsViewMode === "floors") {
    const groups = new Map();
    for (const it of items) {
      const bld = it.r.building || "A";
      const fl = it.r.floor || 1;
      const gKey = `${bld}-${fl}`;
      if (!groups.has(gKey)) groups.set(gKey, { bld, fl, free: 0, list: [] });
      const g = groups.get(gKey);
      if (it.isFree) g.free++;
      g.list.push(it);
    }
    const sortedGroups = Array.from(groups.values()).sort((a, b) => a.bld.localeCompare(b.bld) || a.fl - b.fl);
    grid.innerHTML = sortedGroups
      .map((g) => {
        const flLbl = inLang(`Блок ${g.bld} · ${g.fl}-й этаж`, `${g.bld}-blok · ${g.fl}-qavat`, `Block ${g.bld} · floor ${g.fl}`);
        const chips = g.list
          .map(({ r, isFree, isBest }) => {
            const cls = !isFree ? "busy" : isBest ? "best" : "";
            const prefix = !isFree ? "🔴 " : isBest ? "🔥 " : "🟢 ";
            return `<span class="floor-room-chip ${cls}" onclick="openRoomModal(${jsArg(r.id)})">${prefix}${esc(r.name)}</span>`;
          })
          .join("");
        return `
          <div class="floor-group-card">
            <div class="floor-group-head">
              <span>🏢 ${esc(flLbl)}</span>
              <span style="color:#34d399; font-size:11.5px;">🟢 ${esc(g.free)} / ${esc(g.list.length)}</span>
            </div>
            <div class="floor-room-chips">${chips}</div>
          </div>`;
      })
      .join("");
    return;
  }

  const buildDayDotsHtml = (roomId) => {
    const dm = getRoomDayEvents(roomId, STATE.day);
    let h = '<div class="room-day-dots" title="1–8">';
    for (let s = 1; s <= 8; s++) {
      const busyCls = dm[s] ? " busy" : "";
      const curCls = Number(STATE.slot) === s ? " cur" : "";
      h += `<span class="room-dot${busyCls}${curCls}"></span>`;
    }
    return h + "</div>";
  };

  grid.innerHTML = items
    .map(({ r, isFree, until, ev, isBest }) => {
      const tLabel = t.types[r.type] || r.type;
      const flText = r.floor ? `${r.floor}${t.floorShort}` : "";
      const specs = [tLabel, `${r.capacity || "?"} ${t.seats}`, flText].filter(Boolean).join(" · ");
      const crowdHtml = formatCrowdTagHtml(r.name);
      const dotsHtml = buildDayDotsHtml(r.id);

      if (isFree) {
        const bestStyle = isBest ? "box-shadow: 0 6px 20px -6px rgba(16,185,129,0.28); border-color: rgba(16,185,129,0.35);" : "";
        const badgeTxt = isBest ? `🔥 ${t.freeBadge}` : t.freeBadge;
        return `
          <div class="room-card is-free" style="${bestStyle}" onclick="openRoomModal(${jsArg(r.id)})">
            <div>
              <div class="room-head">
                <span class="room-code" style="font-size:19px;">${esc(r.name)}</span>
                <span class="badge badge-free">${esc(badgeTxt)}</span>
              </div>
              <div class="room-specs">${esc(specs)}</div>
            </div>
            <div>
              <div class="room-foot free-note" style="font-size:12.5px;">🟢 ${esc(until)}</div>
              ${dotsHtml}
              ${crowdHtml}
            </div>
          </div>
        `;
      } else {
        const subj = toNewUz(ev.t || "—");
        const instr = toNewUz(ev.i || "");
        const k = classKind(ev);
        const headBadge = k.isExam
          ? `<span class="badge kbadge-exam">📝 ${esc(k.label)}</span>`
          : `<span class="badge badge-busy">${t.busyBadge}</span>`;
        const topic = (ev.ln && ev.ln !== ev.t) ? `<div class="slot-topic">📖 ${esc(toNewUz(ev.ln))}</div>` : "";
        return `
          <div class="room-card is-busy ${k.isExam ? "is-exam" : ""}" style="opacity: 0.9;" onclick="openRoomModal(${jsArg(r.id)})">
            <div>
              <div class="room-head">
                <span class="room-code" style="font-size:18px;">${esc(r.name)}</span>
                ${headBadge}
              </div>
              <div class="room-specs">${esc(specs)}</div>
            </div>
            <div>
              <div class="room-foot"><b>${esc(subj)}</b>${esc(instr ? " · " + instr : "")}</div>
              ${topic}
              ${kindBadges(ev)}
              ${dotsHtml}
              ${crowdHtml}
            </div>
          </div>
        `;
      }
    })
    .join("");
}

async function refreshCurrentFloorLive() {
  haptic("medium");
  const badge = document.getElementById("liveBadgeText");
  const candidates = getFilteredRoomsForState().slice(0, 28);
  if (!candidates.length) return;

  badge.textContent = "SYNC…";
  try {
    const ids = candidates.map((r) => r.id).join(",");
    const [data, online] = await Promise.all([
      api(`/api/uwed?action=batch_room_events&ids=${encodeURIComponent(ids)}&lang=${encodeURIComponent(STATE.lang)}`),
      loadPublicCampusState(),
    ]);
    if (STATE.isBlocked || STATE.isMaintenanceBlocked) return;
    STATE.serverReachable = online;
    for (const [rid, evList] of Object.entries(data.events || {})) {
      if (Array.isArray(evList)) STATE.eventsByRoom[rid] = evList;
    }
    applyTranslations();
    renderStatusNotice();
    badge.textContent = "LIVE ✓";
  } catch (e) {
    showToast(`⚠️ ${apiErrorText(e)}`);
    badge.textContent = T().liveSync;
    return;
  }
  setTimeout(() => (badge.textContent = T().liveSync), 2200);
}

/* Crowd-sourced Room Status Reporting */
async function reportRoomCrowdStatus(roomName, status) {
  haptic("medium");
  const before = STATE.roomReports[roomName];
  const nextStatus = before && before.status === status && before.mine ? "clear" : status;
  const redraw = () => { renderModalContent(); renderRoomsTab(); renderHomeDashboard(); };

  // Show the change at once, then replace it with what the server has stored.
  if (nextStatus === "clear") delete STATE.roomReports[roomName];
  else STATE.roomReports[roomName] = { room: roomName, status: nextStatus, updated_ms: Date.now(), confirmations: before && before.status === status ? before.confirmations || 1 : 1, mine: true };
  redraw();
  try {
    const res = await api("/api/telemetry", { body: { action: "report_room_status", detail: `${roomName}:${nextStatus}`, room_report: { room: roomName, status: nextStatus } } });
    if (!res.success) throw new ApiError(res.error === "too_many_requests" ? "busy" : "server");
    STATE.roomReports = res.room_reports || {};
    showToast(nextStatus === "clear" ? T().crowdCleared : T().crowdThanks);
  } catch (e) {
    if (before) STATE.roomReports[roomName] = before;
    else delete STATE.roomReports[roomName];
    showToast(`⚠️ ${apiErrorText(e)}`);
  }
  redraw();
}
