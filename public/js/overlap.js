/* ── FRIEND / GROUP OVERLAP FINDER (Общие пары и общие окна) ── */
let ovTimers = { 1: null, 2: null };
let ovFilterMode = "all";

function setOverlapFilter(mode) {
  ovFilterMode = mode || "all";
  ["all", "free", "shared"].forEach((m) => {
    const id = m === "all" ? "ovFltAll" : m === "free" ? "ovFltFree" : "ovFltShared";
    const el = document.getElementById(id);
    if (el) el.classList.toggle("active", ovFilterMode === m);
  });
  renderOverlapOutput();
}

let ovScopeMode = "day"; // "day" | "week"
STATE.overlapPeople = STATE.overlapPeople || [];

function renderOverlapSelectedChips() {
  const box = document.getElementById("ovSelectedList");
  if (!box) return;
  const list = STATE.overlapPeople || [];
  if (!list.length) {
    box.innerHTML = `<span style="font-size:11.5px; color:var(--text-muted);">${inLang("Пока никого. Добавьте студентов, группы или преподавателя ниже.", "Hozirça heç kim yõq. Quyida talaba, guruh yoki õqituvçi qõşing.", "Nobody yet. Add students, groups or a teacher below.")}</span>`;
    return;
  }
  box.innerHTML = list
    .map((p, idx) => {
      const isProf = p.kind === "TEACHER";
      const bg = isProf ? "rgba(139,92,246,0.18)" : "rgba(56,189,248,0.16)";
      const brd = isProf ? "rgba(139,92,246,0.45)" : "rgba(56,189,248,0.4)";
      const clr = isProf ? "#c4b5fd" : "#38bdf8";
      const loadingTxt = p.loading ? " ⏳" : ` (${(p.events || []).length})`;
      return `
        <span style="display:inline-flex; align-items:center; gap:6px; padding:5px 10px; border-radius:99px; background:${bg}; border:1px solid ${brd}; color:${clr}; font-size:12px; font-weight:800;">
          <span>${esc(p.title)}${loadingTxt}</span>
          <span onclick="removeOverlapPerson(${idx})" style="cursor:pointer; opacity:0.85; padding:0 2px;">✕</span>
        </span>`;
    })
    .join("");
}

function setOverlapScope(scope) {
  haptic("light");
  ovScopeMode = scope;
  const dEl = document.getElementById("ovScopeDay");
  const wEl = document.getElementById("ovScopeWeek");
  const chipsWrap = document.getElementById("ovDayChipsWrap");
  if (dEl) dEl.classList.toggle("active", scope === "day");
  if (wEl) wEl.classList.toggle("active", scope === "week");
  if (chipsWrap) chipsWrap.style.display = scope === "day" ? "block" : "none";
  renderOverlapOutput();
}

async function addOverlapPerson(kind, id, title) {
  haptic("medium");
  if (!STATE.overlapPeople) STATE.overlapPeople = [];
  const key = `${kind}:${id}`;
  if (STATE.overlapPeople.some((x) => `${x.kind}:${x.id}` === key)) {
    showToast(inLang("Этот участник уже добавлен", "Bu iştirokçi allaqaçon qõşilgan", "Already added"));
    return;
  }
  const resEl = document.getElementById("ovMultiResults");
  const srchEl = document.getElementById("ovAddSearch");
  if (resEl) resEl.innerHTML = "";
  if (srchEl) srchEl.value = "";

  const entry = { kind, id, title, events: [], loading: true };
  STATE.overlapPeople.push(entry);
  renderOverlapSelectedChips();
  renderOverlapOutput();

  const evs = await fetchPersonScheduleEvents(kind, id);
  entry.events = evs || [];
  entry.loading = false;
  trackEvent("overlap_pick", `${STATE.overlapPeople.length}:${title}`);
  renderOverlapSelectedChips();
  renderOverlapOutput();
}

function removeOverlapPerson(idx) {
  haptic("light");
  if (!STATE.overlapPeople) return;
  STATE.overlapPeople.splice(idx, 1);
  renderOverlapSelectedChips();
  renderOverlapOutput();
}

async function fillOverlapMe() {
  haptic("light");
  try {
    const raw = localStorage.getItem("uwed_pinned_profile");
    if (raw) {
      const p = JSON.parse(raw);
      await addOverlapPerson(p.kind, p.id, `🎓 ${p.title}`);
      showToast(inLang("✅ Вы добавлены в список", "✅ Siz rõyxatga qõşildingiz", "✅ You are on the list"));
      return;
    }
  } catch (_) {}
  showToast(inLang("Сначала закрепите своё расписание в разделе «Студенты» или «Профиль»", "Avval «Talabalar» yoki «Profil» bõlimida jadvalingizni biriktiring", "Pin your timetable in Students or Profile first"));
}

function clearOverlapPeople() {
  haptic("light");
  STATE.overlapPeople = [];
  const sBar = document.getElementById("overlapSummaryBar");
  if (sBar) sBar.innerHTML = "";
  renderOverlapSelectedChips();
  renderOverlapOutput();
}

function openFreeRoomsForSlot(slotId, dayNum = null) {
  haptic("medium");
  if (dayNum) STATE.day = Number(dayNum);
  STATE.slot = Number(slotId) || STATE.slot;
  STATE.onlyFree = true;
  switchTab("rooms");
  renderDayAndSlotChips();
  renderRoomsTab();
}

async function initOverlapDefaults() {
  if (!STATE.overlapPeople || !STATE.overlapPeople.length) {
    try {
      const raw = localStorage.getItem("uwed_pinned_profile");
      if (raw) {
        const p = JSON.parse(raw);
        await addOverlapPerson(p.kind, p.id, `🎓 ${p.title}`);
      }
    } catch (_) {}
  }
  renderOverlapSelectedChips();
  renderOverlapOutput();
}

function onOverlapMultiSearch() {
  clearTimeout(ovTimers[1]);
  const q = ((document.getElementById("ovAddSearch") && document.getElementById("ovAddSearch").value) || "").trim();
  const resBox = document.getElementById("ovMultiResults");
  if (!resBox) return;
  if (q.length < 2) {
    resBox.innerHTML = "";
    return;
  }
  ovTimers[1] = setTimeout(async () => {
    const items = [];
    const seenIds = new Set();
    try {
      const [tRes, sRes] = await Promise.all([
        api(`/api/uwed?action=search_teachers&q=${encodeURIComponent(q)}&lang=${encodeURIComponent(STATE.lang)}`),
        api(`/api/uwed?action=search_students&q=${encodeURIComponent(q)}&lang=${encodeURIComponent(STATE.lang)}`),
      ]);
      for (const t of (tRes.data || []).slice(0, 4)) {
        if (!seenIds.has(`T:${t.id}`)) {
          seenIds.add(`T:${t.id}`);
          items.push({ kind: "TEACHER", id: t.id, title: `👨‍🏫 ${toNewUz(t.full_name)}` });
        }
      }
      for (const s of (sRes.data || []).slice(0, 5)) {
        if (!seenIds.has(`S:${s.id}`)) {
          seenIds.add(`S:${s.id}`);
          const resolved = resolveStudentDisplayName(s);
          items.push({ kind: "STUDENT", id: s.id, title: `🎓 ${resolved.name}` });
        }
      }
    } catch (_) {}

    const qUp = q.toUpperCase();
    for (const r of STATE.rooms) {
      for (const ev of STATE.eventsByRoom[r.id] || []) {
        if (ev.g) {
          const parts = String(ev.g).match(/[A-Za-z0-9\-]+/g) || [];
          for (const part of parts) {
            const pClean = part.trim();
            const gid = `grp:${pClean}`;
            if (pClean.length >= 2 && pClean.toUpperCase().includes(qUp) && !seenIds.has(`S:${gid}`)) {
              seenIds.add(`S:${gid}`);
              items.push({ kind: "STUDENT", id: gid, title: `👥 ${inLang("Группа", "Guruh", "Group")} ${pClean}` });
            }
          }
        }
        if (ev.c && ev.c.toUpperCase().includes(qUp) && !seenIds.has(`C:${ev.c}`)) {
          seenIds.add(`C:${ev.c}`);
          items.push({ kind: "STREAM", id: ev.c, title: `📚 ${ev.c} (${toNewUz(ev.t)})` });
        }
        if (items.length >= 12) break;
      }
      if (items.length >= 12) break;
    }

    resBox.innerHTML = items.length
      ? items
          .map((it) => {
            const safeT = it.title;
            return `
              <div class="list-item" style="padding:9px 12px;" onclick="addOverlapPerson(${jsArg(it.kind)}, ${jsArg(it.id)}, ${jsArg(safeT)})">
                <div class="list-title" style="font-size:13px;">${esc(it.title)}</div>
                <span style="color:#34d399; font-size:12px; font-weight:800;">+ ${inLang("Добавить", "Qõşiş", "Add")}</span>
              </div>
            `;
          })
          .join("")
      : `<div class="empty-msg" style="padding:8px;">${inLang("Ничего не найдено", "Heç narsa topilmadi", "Nothing found")}</div>`;
  }, 260);
}

async function fetchPersonScheduleEvents(kind, id) {
  if (kind === "STREAM") {
    const list = [];
    for (const r of STATE.rooms) {
      for (const ev of STATE.eventsByRoom[r.id] || []) {
        if (ev.c === id || ev.t === id) {
          list.push({
            week_day: ev.d,
            slot_id: ev.s,
            title: ev.t,
            room_number: r.name || r.room_name,
            instructor: ev.i,
          });
        }
      }
    }
    return list;
  }
  return (await loadPersonSchedule(kind, id)).events;
}

/** A group's week rebuilt from the room timetable already on the device. */
function groupEventsOnDevice(id) {
  const group = /^grp[:_]/i.test(String(id)) ? String(id).replace(/^grp[:_]/i, "").toUpperCase() : "";
  if (!group) return [];
  const inGroup = (ev) => String(ev.grp || ev.g || "").toUpperCase().split(/[\s,;]+/).includes(group);
  return STATE.rooms.flatMap((r) => (STATE.eventsByRoom[r.id] || []).filter(inGroup).map((ev) => ({
    week_day: ev.d, slot_id: ev.s, title: ev.t, room_number: r.name || r.room_name, instructor: ev.i, groups: ev.grp || ev.g, study_type: ev.st, lesson_name: ev.ln,
  })));
}

/**
 * Timetable of a person or group for the current week.
 * `live` tells a real answer (even an empty one) from the offline fallback.
 */
async function loadPersonSchedule(kind, id) {
  if (kind === "STREAM") return { events: await fetchPersonScheduleEvents(kind, id), live: false, week: null };
  try {
    const data = await api(`/api/uwed?action=events&type=${kind}&id=${encodeURIComponent(id)}&lang=${encodeURIComponent(STATE.lang)}`);
    if (Array.isArray(data.data) && (data.data.length || !data.fallback)) {
      return { events: data.data, live: !data.fallback && !data.stale, week: data.week || null };
    }
  } catch (e) {
    console.warn("schedule not loaded:", e.code || e);
  }
  return { events: groupEventsOnDevice(id), live: false, week: null };
}

async function chooseOverlapPerson(slotNum, kind, id, title) {
  haptic("medium");
  const resEl = document.getElementById(`ovResults${slotNum}`);
  const srchEl = document.getElementById(`ovSearch${slotNum}`);
  const chEl = document.getElementById(`ovP${slotNum}Chosen`);
  if (resEl) resEl.innerHTML = "";
  if (srchEl) srchEl.value = "";
  if (chEl) chEl.textContent = `✓ ${title}`;
  STATE.overlap[`p${slotNum}`] = { kind, id, title, events: [] };
  const evs = await fetchPersonScheduleEvents(kind, id);
  STATE.overlap[`p${slotNum}`] = { kind, id, title, events: evs };
  trackEvent("overlap_pick", `${slotNum}:${title}`);
  renderOverlapOutput();
}

function renderOverlapOutput() {
  const t = T();
  const box = document.getElementById("overlapComparisonOutput");
  const sumBar = document.getElementById("overlapSummaryBar");
  if (!box) return;

  const people = STATE.overlapPeople || [];
  if (people.length < 2) {
    if (sumBar) sumBar.innerHTML = "";
    box.innerHTML = `<div class="empty-msg">${inLang("Добавьте минимум 2 участников (например, вас, друзей из других групп и профессора), чтобы найти общее свободное время!", "Umumiy bõş vaqtni topiş uçun kamida 2 kişi tanlang!", "Add at least 2 people (you, friends from other groups, a professor) to find a common free time.")}</div>`;
    return;
  }
  if (people.some((p) => p.loading)) {
    box.innerHTML = `<div class="empty-msg">⏳ ${inLang("Загружаем расписание участников...", "Jadvallar yuklanmoqda...", "Loading timetables...")}</div>`;
    return;
  }

  const slotsList = (STATE.slots && STATE.slots.length ? STATE.slots : [
    { id: 1, start_time: "08:30", end_time: "09:40" },
    { id: 2, start_time: "09:55", end_time: "11:05" },
    { id: 3, start_time: "11:20", end_time: "12:30" },
    { id: 4, start_time: "12:45", end_time: "13:55" },
    { id: 5, start_time: "14:30", end_time: "15:40" },
    { id: 6, start_time: "15:55", end_time: "17:05" },
    { id: 7, start_time: "17:20", end_time: "18:30" },
    { id: 8, start_time: "18:45", end_time: "19:55" },
  ]);

  const daysToCheck = ovScopeMode === "week" ? [1, 2, 3, 4, 5, 6] : [Number(STATE.day || 1)];
  let totalFreeSlots = 0;
  let totalSharedSlots = 0;
  const htmlSections = [];

  for (const d of daysToCheck) {
    const maps = people.map((p) => {
      const m = {};
      for (const e of p.events || []) {
        if (Number(e.week_day || e.d) === d && (e.slot_id || e.s)) {
          m[Number(e.slot_id || e.s)] = e;
        }
      }
      return m;
    });

    const dayRows = [];
    for (const s of slotsList) {
      const sid = Number(s.id);
      const evs = maps.map((m) => m[sid] || null);
      const busyPeople = [];
      const freePeople = [];
      evs.forEach((ev, idx) => {
        if (ev) busyPeople.push({ p: people[idx], ev });
        else freePeople.push(people[idx]);
      });
      const allFree = busyPeople.length === 0;
      const allSameClass =
        busyPeople.length === people.length &&
        busyPeople.every((x) => {
          const first = busyPeople[0].ev;
          const r1 = String(first.room_number || first.r || "").toUpperCase();
          const r2 = String(x.ev.room_number || x.ev.r || "").toUpperCase();
          const t1 = String(first.title || first.t || "").toLowerCase();
          const t2 = String(x.ev.title || x.ev.t || "").toLowerCase();
          return (r1 && r1 === r2) || (t1 && t1 === t2);
        });

      if (allFree) totalFreeSlots++;
      if (allSameClass) totalSharedSlots++;

      if (ovFilterMode === "free" && !allFree) continue;
      if (ovFilterMode === "shared" && !allSameClass) continue;
      if (ovScopeMode === "week" && ovFilterMode === "all" && !allFree && !allSameClass) continue;

      if (allFree) {
        dayRows.push(`
          <div class="slot-row free">
            <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
            <div class="slot-info">
              <div class="slot-subj" style="color:#34d399;">🟢 ${esc(inLang(`Все ${people.length} свободны!`, `Barça (${people.length}) bõş!`, `All ${people.length} are free!`))}</div>
              <div class="slot-meta">${esc(people.map((p) => p.title).join(" · "))}</div>
              <button class="btn-sm" style="margin-top:6px; font-size:11px;" onclick="openFreeRoomsForSlot(${sid}, ${d})">🚪 ${inLang("Свободные аудитории в это окно", "Bu vaqtda bõş xonalar", "Free rooms at this time")}</button>
            </div>
          </div>`);
      } else if (allSameClass) {
        const ev0 = busyPeople[0].ev;
        dayRows.push(`
          <div class="slot-row" style="border-left:4px solid #38bdf8; background:rgba(56,189,248,0.09);">
            <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
            <div class="slot-info">
              <div class="slot-subj" style="color:#38bdf8;">🤝 ${inLang("Общая пара!", "Umumiy dars!", "Shared class!")} ${esc(toNewUz(ev0.title || ev0.t || ""))}</div>
              <div class="slot-meta" style="margin-top:3px;">🚪 <b>${esc(ev0.room_number || ev0.r || "—")}</b> · 👨‍🏫 ${esc(toNewUz(ev0.instructor || ev0.i || "—"))}</div>
            </div>
          </div>`);
      } else {
        const cls = busyPeople.length === people.length ? "busy" : "warn";
        const hdr = inLang(`Свободны ${freePeople.length} из ${people.length}`, `${freePeople.length} / ${people.length} bõş`, `${freePeople.length} of ${people.length} free`);
        const lines = people
          .map((p, idx) => {
            const ev = evs[idx];
            return ev
              ? `🔴 <b>${esc(p.title)}:</b> ${esc(ev.room_number || ev.r || "?")} (${esc(toNewUz(ev.title || ev.t || ""))})`
              : `🟢 <b>${esc(p.title)}:</b> ${t.ovPersonFree || inLang("Свободен", "Bõş", "Free")}`;
          })
          .join("<br>");
        dayRows.push(`
          <div class="slot-row ${cls}">
            <div class="slot-time">${t.pairLabel(sid)}<span>${s.start_time}–${s.end_time}</span></div>
            <div class="slot-info">
              <div class="slot-subj">${hdr}</div>
              <div class="slot-meta" style="line-height:1.5; margin-top:4px;">${lines}</div>
            </div>
          </div>`);
      }
    }

    if (ovScopeMode === "week") {
      const dayTitle = (t.daysFull && t.daysFull[d]) || t.daysShort[d];
      htmlSections.push(`
        <div style="margin-bottom:12px;">
          <div style="font-size:12.5px; font-weight:800; color:#38bdf8; margin-bottom:6px;">📌 ${esc(dayTitle)}</div>
          ${dayRows.length ? dayRows.join("") : `<div style="font-size:11.5px; color:var(--text-muted); padding:6px 10px;">${inLang("Нет общих окон в этот день", "Bu kuni umumiy bõş vaqt yõq", "No common free time on this day")}</div>`}
        </div>`);
    } else {
      htmlSections.push(...dayRows);
    }
  }

  if (sumBar) {
    sumBar.innerHTML = `
      <div class="panel" style="display:flex; justify-content:space-around; align-items:center; padding:10px 12px; margin-bottom:10px; gap:8px;">
        <div style="text-align:center;">
          <div style="font-size:18px; font-weight:800; color:#a78bfa;">${people.length}</div>
          <div style="font-size:11px; color:var(--text-muted);">👥 ${inLang("Участников", "Iştirokçi", "People")}</div>
        </div>
        <div style="width:1px; height:28px; background:var(--border);"></div>
        <div style="text-align:center;">
          <div style="font-size:18px; font-weight:800; color:#34d399;">${totalFreeSlots}</div>
          <div style="font-size:11px; color:var(--text-muted);">🟢 ${inLang("Общие окна", "Bõş vaqtlar", "Common free time")}</div>
        </div>
        <div style="width:1px; height:28px; background:var(--border);"></div>
        <div style="text-align:center;">
          <div style="font-size:18px; font-weight:800; color:#38bdf8;">${totalSharedSlots}</div>
          <div style="font-size:11px; color:var(--text-muted);">🤝 ${inLang("Общие пары", "Umumiy dars", "Shared classes")}</div>
        </div>
      </div>`;
  }

  if (!htmlSections.length) {
    box.innerHTML = `<div class="empty-msg">${inLang("В этот день по выбранному фильтру совпадений нет. Попробуйте режим «🗓 Вся неделя»!", "Bu kuni mos keluvçi vaqt topilmadi. «🗓 Butun hafta» rejimini sinab kõring!", "Nothing matches on this day. Try “🗓 Whole week”.")}</div>`;
    return;
  }
  box.innerHTML = htmlSections.join("");
}
