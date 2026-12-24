function renderHomeDashboard() {
  const t = T();
  const cur = detectCurrentSlotAndDay();
  const ready = Boolean(STATE.rooms.length && STATE.eventsLoaded);
  let totalFreeAll = 0;

  for (const b of ["A", "B", "D"]) {
    const bRooms = STATE.rooms.filter((r) => r.building === b && isTeachingRoom(r));
    let bFree = 0;
    if (ready) {
      for (const r of bRooms) {
        const dayMap = getRoomDayEvents(r.id, cur.day);
        const rep = STATE.roomReports[r.name];
        const isCrowdBusy = rep && (rep.status === "busy_students" || rep.status === "locked");
        if (!dayMap[cur.slot] && !isCrowdBusy) bFree++;
      }
    }
    totalFreeAll += bFree;
    const pct = ready && bRooms.length ? Math.round((bFree / bRooms.length) * 100) : 0;
    const fEl = document.getElementById(`homeBlk${b}Free`);
    if (fEl) fEl.textContent = ready ? t.freeShort(bFree, bRooms.length) : "…";
    const barEl = document.getElementById(`homeBlk${b}Bar`);
    if (barEl) barEl.style.width = `${pct}%`;
  }
  const heroCnt = document.getElementById("heroFreeCount");
  if (heroCnt) heroCnt.textContent = ready ? totalFreeAll : "…";

  // Render Unified Academic Hub summary (Moodle + GPA + Pinned Schedule)
  try {
    const isRu = STATE.lang === "ru";
    const isEn = STATE.lang === "en";
    const mdlValEl = document.getElementById("homeAcadMoodleVal");
    const gpaValEl = document.getElementById("homeAcadGpaVal");
    const schValEl = document.getElementById("homeAcadSchedVal");
    const schLblEl = document.getElementById("homeAcadSchedLbl");
    const syncBadge = document.getElementById("homeAcadSyncBadge");
    if (schLblEl) schLblEl.textContent = isRu ? "РАСПИСАНИЕ" : (isEn ? "SCHEDULE" : "JADVAL");

    const mdlIdent = getVerifiedMoodleIdentity();
    if (mdlValEl) {
      if (mdlIdent) {
        const nowSec = Math.floor(Date.now() / 1000);
        const soonCnt = (mdlIdent.deadlines || []).filter((d) => d.time && d.time > nowSec).length;
        mdlValEl.textContent = soonCnt ? `⏰ ${soonCnt} ${isRu ? "дедл." : (isEn ? "due" : "dedl.")}` : `✅ ${isRu ? "Связан" : (isEn ? "Linked" : "Ulangan")}`;
        mdlValEl.style.color = soonCnt ? "#fbbf24" : "#34d399";
      } else {
        mdlValEl.textContent = isRu ? "Подключить →" : (isEn ? "Connect →" : "Ulaş →");
        mdlValEl.style.color = "#38bdf8";
      }
    }
    if (syncBadge) {
      const botSynced = Boolean(STATE.serverMoodle && STATE.serverMoodle.connected);
      syncBadge.textContent = botSynced ? (isRu ? "🔔 Бот синхр." : (isEn ? "🔔 Bot synced" : "🔔 Bot bilan sinx.")) : "";
    }
    if (gpaValEl) {
      const calcGpa = document.getElementById("gpaCalculatedVal");
      const savedGpa = localStorage.getItem("uwed_hemis_gpa_val") || (calcGpa && calcGpa.textContent !== "0.00" ? calcGpa.textContent : "");
      gpaValEl.textContent = savedGpa ? `${savedGpa} / 5.0` : (isRu ? "Открыть →" : (isEn ? "Open →" : "Oçiş →"));
    }
    if (schValEl) {
      const pinRaw = localStorage.getItem("uwed_pinned_profile");
      if (pinRaw) {
        const pin = JSON.parse(pinRaw);
        schValEl.textContent = (pin.title || "").split(" ").slice(0, 2).join(" ") || (isRu ? "Моё" : "Mening");
      } else {
        schValEl.textContent = isRu ? "Выбрать →" : (isEn ? "Select →" : "Tanlaş →");
      }
    }

    // Unified "My Day" summary card (Classes + Moodle Deadlines + Nearest HEMIS Exam)
    const myDayCard = document.getElementById("homeMyDayCard");
    const myDayBody = document.getElementById("homeMyDayBody");
    const myDayTitle = document.getElementById("homeMyDayTitle");
    const myDayOpen = document.getElementById("homeMyDayOpenLbl");
    if (myDayCard && myDayBody) {
      if (myDayTitle) myDayTitle.textContent = isRu ? "☀️ Мой день" : (isEn ? "☀️ My Day" : "☀️ Mening kunim");
      if (myDayOpen) myDayOpen.textContent = isRu ? "Календарь →" : (isEn ? "Calendar →" : "Kalendar →");
      const parts = [];
      const todayClasses = (STATE.pinnedScheduleEvents || [])
        .filter((e) => Number(e.week_day || e.d) === Number(cur.day))
        .sort((a, b) => Number(a.slot_id || a.s) - Number(b.slot_id || b.s));
      if (todayClasses.length) {
        const nextCls = todayClasses.find((e) => Number(e.slot_id || e.s) >= Number(cur.slot)) || todayClasses[0];
        const nextSlot = STATE.slots.find((s) => Number(s.id) === Number(nextCls.slot_id || nextCls.s));
        parts.push(
          `📚 <b>${todayClasses.length} ${isRu ? "пар(ы)" : "dars"}</b>` +
            (nextCls ? ` · ${isRu ? "ближ." : "keyingi"}: <b>${toNewUz(nextCls.title || nextCls.t || "").slice(0, 28)}</b>${nextSlot ? ` (${nextSlot.start_time})` : ""}` : "")
        );
      }
      if (mdlIdent && Array.isArray(mdlIdent.deadlines)) {
        const nowSec = Math.floor(Date.now() / 1000);
        const soon48 = mdlIdent.deadlines.filter((d) => d.time && d.time > nowSec && d.time - nowSec <= 48 * 3600);
        if (soon48.length) {
          parts.push(`⏳ <b>${soon48.length} ${isRu ? "дедл. Moodle в 48ч" : "Moodle dedlayn (48s)"}</b>: ${soon48[0].name || ""}`);
        }
      }
      try {
        const hp = JSON.parse(localStorage.getItem("uwed_hemis_profile") || "null");
        const todayIso = getTashkentNow().toISOString().slice(0, 10);
        const nextEx = (hp && Array.isArray(hp.exams) ? hp.exams : [])
          .filter((ex) => ex && ex.date && String(ex.date) >= todayIso)
          .sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
        if (nextEx) {
          parts.push(`📝 <b>${isRu ? "Ближайший экзамен" : "Yaqin imtihon"}:</b> ${toNewUz(nextEx.subject || "")} (${nextEx.date}${nextEx.time ? ` ${nextEx.time}` : ""})`);
        }
      } catch (_) {}
      if (parts.length) {
        myDayBody.innerHTML = parts.map((p) => `<div style="margin-bottom:3px;">${p}</div>`).join("");
        myDayCard.style.display = "block";
      } else {
        myDayCard.style.display = "none";
      }
    }
  } catch (_) {}

  // Show Add-to-Home-Screen shortcut prompt banner when appropriate
  try { initHomeScreenShortcutPrompt(); } catch (_) {}

  // Render Additional Campus Facilities strip from campus_data.json & snapshot rooms (C, TTJ-B, SOK, Basseyn, ECO, F, KPP)
  try {
    const strip = document.getElementById("homeExtraCampusStrip");
    if (strip) {
      const bList = (STATE.campusData && STATE.campusData.buildings) || [];
      const extras = bList.filter((b) => !["A", "B", "D"].includes(b.code));
      const icons = { C: "🏛", SOK: "🏋️", Basseyn: "🏊", ECO: "🌿", F: "🏢", KPP: "🚪" };
      const hasTtj = STATE.rooms.some((r) => r.building === "TTJ-B");
      const chips = [];
      if (hasTtj) {
        chips.push(`<div class="campus-extra-chip" onclick="openBlockFromHome('TTJ-B')">🏠 TTJ-B</div>`);
      }
      for (const b of extras) {
        const nm = b["name_" + (STATE.lang === "ru" ? "ru" : "uz")] || b.name_uz || b.code;
        const ic = icons[b.code] || "📍";
        chips.push(`<div class="campus-extra-chip" onclick="switchTab('map'); setTimeout(()=>selectMap3DBuilding('${b.code}'), 200);">${ic} ${nm}</div>`);
      }
      strip.innerHTML = chips.join("");
      strip.style.display = chips.length ? "flex" : "none";
    }
  } catch (_) {}
}

function openQuickFreeRooms() {
  haptic("medium");
  const cur = detectCurrentSlotAndDay();
  STATE.day = cur.day;
  STATE.slot = cur.slot;
  STATE.building = "ALL";
  STATE.floor = null;
  STATE.onlyFree = true;
  selectBuilding("ALL");
  switchTab("rooms");
  trackEvent("quick_free_now");
}

function openBlockFromHome(b) {
  haptic("medium");
  selectBuilding(b);
  switchTab("rooms");
  trackEvent("select_block", b);
}

function switchTab(tab) {
  haptic("light");
  STATE.tab = tab;
  ["home", "rooms", "events", "exams", "teachers", "students", "overlap", "map", "feedback", "moodle", "gpa", "opps", "docs", "lf", "profile"].forEach((k) => {
    const sec = document.getElementById(`tab-${k}`);
    if (sec) sec.style.display = k === tab ? "block" : "none";
    const nav = document.getElementById(`nav-${k}`);
    if (nav) nav.classList.toggle("active", k === tab || (tab === "map" && k === "rooms"));
  });
  if (tab === "home") renderHomeDashboard();
  if (tab === "rooms") renderRoomsTab();
  if (tab === "map") {
    renderMapTab();
    initMap3D();
  }
  if (tab === "events") renderEventsTab();
  if (tab === "exams") renderExamsTab();
  if (tab === "overlap") initOverlapDefaults();
  if (tab === "moodle") initMoodleTab();
  if (tab === "gpa") renderGpaTab();
  if (tab === "opps") renderOppsTab();
  if (tab === "docs") renderDocsTab();
  if (tab === "lf") loadLfTab();
  if (tab === "profile") renderProfileTab();
  window.scrollTo({ top: 0, behavior: "smooth" });
  trackEvent("navigate_tab", tab);
}

/* ─── SEARCH HISTORY & STUDENT FULL NAME ALIASES ─── */
function getStudentAliases() {
  try {
    return JSON.parse(localStorage.getItem("uwed_student_aliases") || "{}") || {};
  } catch (_) {
    return {};
  }
}
function getStudentAlias(id) {
  if (!id) return "";
  return getStudentAliases()[String(id)] || "";
}
function setStudentAlias(id, name) {
  if (!id) return;
  const map = getStudentAliases();
  const clean = String(name || "").trim();
  if (clean) map[String(id)] = clean;
  else delete map[String(id)];
  try {
    localStorage.setItem("uwed_student_aliases", JSON.stringify(map));
  } catch (_) {}
}

function resolveStudentDisplayName(s) {
  if (!s) return { name: "", sub: "", isNumericOnly: false, rawId: "" };
  const sid = String(s.id || "");
  const alias = getStudentAlias(sid);
  const rawFull = String(s.full_name || s.name || "").trim();
  const partsName = [s.last_name || s.surname, s.first_name, s.middle_name || s.patronymic]
    .map((x) => String(x || "").trim())
    .filter(Boolean)
    .join(" ");
  const group = String(s.group_name || s.group || s.academic_group || "").trim();
  const idNum = String(s.student_id_number || s.code || (rawFull && /^\d+$/.test(rawFull) ? rawFull : "")).trim();

  // Check if this student matches the user's own HEMIS/Moodle identity
  let ownName = "";
  try {
    const hp = JSON.parse(localStorage.getItem("uwed_hemis_profile") || "null");
    const mdl = JSON.parse(localStorage.getItem("uwed_moodle_cache") || "null");
    const pinned = JSON.parse(localStorage.getItem("uwed_pinned_profile") || "null");
    if (pinned && String(pinned.id) === sid) {
      if (hp && hp.full_name) ownName = hp.full_name;
      else if (mdl && mdl.user && mdl.user.fullname) ownName = mdl.user.fullname;
    }
    if (!ownName && hp && hp.student_id_number && idNum && String(hp.student_id_number) === idNum && hp.full_name) {
      ownName = hp.full_name;
    }
  } catch (_) {}

  const bestTextName = alias || ownName || (partsName && !/^\d+$/.test(partsName) ? partsName : "") || (rawFull && !/^\d+$/.test(rawFull) ? rawFull : "");
  const isNumericOnly = !bestTextName;
  const displayName = bestTextName
    ? (idNum && !bestTextName.includes(idNum) ? `${toNewUz(bestTextName)} (${idNum})` : toNewUz(bestTextName))
    : toNewUz(rawFull || idNum || sid);
  const subParts = [];
  if (group) subParts.push(group);
  if (alias) subParts.push(STATE.lang === "ru" ? "Имя сохранено" : "Ism saqlangan");
  else if (isNumericOnly) subParts.push(STATE.lang === "ru" ? "ID студента (нажмите, чтобы открыть и подписать имя)" : "Talaba ID (ochib ism qo'shish mumkin)");
  return { name: displayName, sub: subParts.join(" · "), isNumericOnly, rawId: idNum || rawFull };
}

function getSearchHistory() {
  try {
    const arr = JSON.parse(localStorage.getItem("uwed_search_history_v1") || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function addToSearchHistory(entry) {
  if (!entry || !entry.kind || !entry.id) return;
  try {
    const list = getSearchHistory().filter((x) => !(x.kind === entry.kind && String(x.id) === String(entry.id)));
    list.unshift({
      kind: entry.kind,
      id: String(entry.id),
      title: String(entry.title || entry.id).slice(0, 80),
      sub: String(entry.sub || "").slice(0, 60),
      ts: Date.now(),
    });
    localStorage.setItem("uwed_search_history_v1", JSON.stringify(list.slice(0, 12)));
  } catch (_) {}
}

function clearSearchHistory() {
  haptic("light");
  try { localStorage.removeItem("uwed_search_history_v1"); } catch (_) {}
  const hBox = document.getElementById("heroGlobalSearchResults");
  if (hBox) hBox.style.display = "none";
  if (STATE.currentTab === "students") renderStudentsDefault();
  showToast(STATE.lang === "ru" ? "История поиска очищена" : "Qidiruv tarixi tozalandi");
}

function openHistoryEntry(kind, id, title) {
  const hBox = document.getElementById("heroGlobalSearchResults");
  if (hBox) hBox.style.display = "none";
  if (kind === "ROOM") openRoomModal(id);
  else if (kind === "STREAM") openStreamModal(id);
  else openPersonModal(kind, id, title);
}

function renderSearchHistoryHtml(filterKind = null) {
  const isRu = STATE.lang === "ru";
  let list = getSearchHistory();
  if (filterKind) list = list.filter((x) => x.kind === filterKind);
  if (!list.length) return "";
  const iconFor = (k) => (k === "ROOM" ? "🚪" : k === "TEACHER" ? "👨‍🏫" : k === "STREAM" ? "📚" : "🎓");
  return `
    <div style="margin-bottom:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; padding:4px 4px 6px;">
        <span style="font-size:11.5px; font-weight:800; color:var(--text-muted); text-transform:uppercase;">🕘 ${isRu ? "История поиска" : "Qidiruv tarixi"}</span>
        <button onclick="clearSearchHistory()" style="background:none; border:none; color:#fb7185; font-size:11.5px; font-weight:700; cursor:pointer; padding:2px 6px;">${isRu ? "Очистить" : "Tozalash"}</button>
      </div>
      <div style="display:flex; flex-direction:column; gap:6px;">
        ${list
          .slice(0, 8)
          .map((h) => {
            const alias = h.kind === "STUDENT" ? getStudentAlias(h.id) : "";
            const dispTitle = alias ? `${alias} (${h.title.replace(/^🎓\s*/, "").replace(/^Talaba:\s*/i, "").replace(/^Студент:\s*/i, "")})` : h.title;
            const safeT = dispTitle.replace(/'/g, "\\'");
            return `
              <div class="list-item" style="padding:9px 12px;" onclick="openHistoryEntry('${h.kind}', '${h.id}', '${safeT}')">
                <div class="list-main">
                  <div class="list-title" style="font-size:13px;">${iconFor(h.kind)} ${dispTitle}</div>
                  ${h.sub ? `<div class="list-sub" style="font-size:11px;">${h.sub}</div>` : ""}
                </div>
                <span style="color:var(--text-muted); font-size:16px;">›</span>
              </div>`;
          })
          .join("")}
      </div>
    </div>`;
}

function onHeroGlobalSearchFocus() {
  const inp = document.getElementById("heroGlobalSearchInput");
  const box = document.getElementById("heroGlobalSearchResults");
  if (!box || !inp) return;
  if ((inp.value || "").trim().length >= 2) {
    onHeroGlobalSearch(inp.value);
    return;
  }
  const histHtml = renderSearchHistoryHtml(null);
  if (histHtml) {
    box.innerHTML = `<div style="padding:6px 4px;">${histHtml}</div>`;
    box.style.display = "block";
  }
}

document.addEventListener("click", (e) => {
  const wrap = document.querySelector(".hero-search-wrap");
  const box = document.getElementById("heroGlobalSearchResults");
  if (wrap && box && !wrap.contains(e.target)) {
    box.style.display = "none";
  }
});

function normSearchStr(s) {
  const cyr = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y",
    к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
    х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
    ў: "o", қ: "q", ғ: "g", ҳ: "h",
  };
  return String(s || "")
    .toLowerCase()
    .replace(/[ʻ’'`‘]/g, "")
    .split("")
    .map((ch) => (cyr[ch] !== undefined ? cyr[ch] : ch))
    .join("")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function smartPersonMatch(fullName, query) {
  const qNorm = normSearchStr(query);
  if (!qNorm) return true;
  const nNorm = normSearchStr(fullName);
  if (!nNorm) return false;
  if (nNorm.includes(qNorm)) return true;
  const qTokens = qNorm.split(" ").filter(Boolean);
  const nTokens = nNorm.split(" ").filter(Boolean);
  return qTokens.every((qt) =>
    nTokens.some((nt) => {
      if (nt.includes(qt)) return true;
      if (nt.length <= 2 && qt.startsWith(nt)) return true;
      if (qt.length === 1 && nt.startsWith(qt)) return true;
      return false;
    })
  );
}

function clearHeroGlobalSearch() {
  const inp = document.getElementById("heroGlobalSearchInput");
  const btn = document.getElementById("heroSearchClearBtn");
  const box = document.getElementById("heroGlobalSearchResults");
  if (inp) { inp.value = ""; inp.focus(); }
  if (btn) btn.style.display = "none";
  if (box) box.style.display = "none";
}

/* ─── GLOBAL HERO SEARCH (Rooms, Teachers, Buildings, Leadership, Docs) ─── */
function onHeroGlobalSearch(rawQ) {
  const box = document.getElementById("heroGlobalSearchResults");
  const clrBtn = document.getElementById("heroSearchClearBtn");
  const q = (rawQ || "").trim().toLowerCase();
  if (clrBtn) clrBtn.style.display = rawQ && rawQ.length ? "block" : "none";
  if (q.length < 2) {
    onHeroGlobalSearchFocus();
    return;
  }
  const hits = [];
  // 1. Rooms
  for (const r of STATE.rooms) {
    if ((r.name || "").toLowerCase().includes(q) || (r.building || "").toLowerCase() === q) {
      hits.push({
        icon: "🚪",
        title: r.name,
        sub: `${r.building}-blok · ${r.floor || 1}-qavat`,
        act: () => { box.style.display = "none"; openRoomModal(r.id); },
      });
      if (hits.length >= 4) break;
    }
  }
  // 2. Teachers (supports First+Last, Last+First, initials, Cyrillic/Latin)
  for (const tc of STATE.teachers) {
    if (smartPersonMatch(tc.full_name || "", rawQ)) {
      hits.push({
        icon: "👨‍🏫",
        title: toNewUz(tc.full_name),
        sub: "Õqituvçi radari va jadvali",
        act: () => {
          box.style.display = "none";
          openPersonModal("TEACHER", tc.id, tc.full_name);
        },
      });
      if (hits.length >= 8) break;
    }
  }
  // 3. Buildings & Campus Rooms from campus_data.json
  const bList = (STATE.campusData && STATE.campusData.buildings) || [];
  for (const b of bList) {
    const bName = b["name_" + (STATE.lang === "ru" ? "ru" : "uz")] || b.name_uz || b.code;
    if (bName.toLowerCase().includes(q) || (b.code || "").toLowerCase() === q) {
      hits.push({
        icon: "🏢",
        title: bName,
        sub: "3D Xarita",
        act: () => {
          box.style.display = "none";
          switchTab("map");
          setTimeout(() => selectMap3DBuilding(b.code), 250);
        },
      });
    }
    for (const rm of b.rooms || []) {
      const rTitle = rm["name_" + (STATE.lang === "ru" ? "ru" : "uz")] || rm.name_uz || "";
      if (rTitle.toLowerCase().includes(q)) {
        hits.push({
          icon: "📍",
          title: rTitle,
          sub: `${bName} · ${rm.floor || 1}-qavat`,
          act: () => {
            box.style.display = "none";
            switchTab("map");
            setTimeout(() => selectMap3DBuilding(b.code), 250);
          },
        });
      }
    }
  }
  // 4. Leadership
  for (const ld of (STATE.campusData && STATE.campusData.leadership) || []) {
    const lName = (ld.name && (ld.name[STATE.lang] || ld.name.uz)) || "";
    const lTitle = (ld.title && (ld.title[STATE.lang] || ld.title.uz)) || "";
    if (lName.toLowerCase().includes(q) || lTitle.toLowerCase().includes(q)) {
      hits.push({
        icon: "👔",
        title: lName,
        sub: lTitle,
        act: () => {
          box.style.display = "none";
          switchTab("docs");
        },
      });
    }
  }

  if (!hits.length) {
    hits.push({
      icon: "🎓",
      title: `Talaba qidiruvi: "${rawQ}"`,
      sub: "Talabalar jadvalidan qidirish →",
      act: () => {
        box.style.display = "none";
        switchTab("students");
        const sInp = document.getElementById("studentSearchInput");
        if (sInp) {
          sInp.value = rawQ;
          onStudentSearchInput();
        }
      },
    });
  }

  window.__heroHits = hits.slice(0, 10);
  box.innerHTML = window.__heroHits
    .map(
      (h, idx) => `
      <div onclick="window.__heroHits[${idx}].act()" style="display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:11px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,0.06);">
        <span style="font-size:18px;">${h.icon}</span>
        <div style="min-width:0;flex:1;">
          <div style="font-size:13px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${h.title}</div>
          <div style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${h.sub}</div>
        </div>
        <span style="color:#38bdf8;font-size:12px;font-weight:800;">→</span>
      </div>`
    )
    .join("");
  box.style.display = "block";
}
