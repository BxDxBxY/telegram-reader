const STATE = {
  lang: localStorage.getItem("uwed_lang") || "ru",
  theme: localStorage.getItem("uwed_theme") || "dark",
  isAdmin: false,
  tab: "home",
  building: "ALL",
  floor: null,
  day: 1,
  slot: 1,
  onlyFree: true,
  includeOffices: false,
  fbRating: 5,
  eventCat: "all",
  eventChannel: "all",
  eventSort: "date",
  eventsPage: 1,
  expandedEvents: new Set(),
  isoBlock: "B",
  isoFloor: 1,
  walkingTarget: "A",
  trackedChannels: ["uwed_official"],
  attendingEvents: [],
  selectedDateStr: new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10),
  slots: [
    { id: 1, start_time: "08:30", end_time: "09:40" },
    { id: 2, start_time: "09:55", end_time: "11:05" },
    { id: 3, start_time: "11:20", end_time: "12:30" },
    { id: 4, start_time: "12:45", end_time: "13:55" },
    { id: 5, start_time: "14:30", end_time: "15:40" },
    { id: 6, start_time: "15:55", end_time: "17:05" },
    { id: 7, start_time: "17:20", end_time: "18:30" },
    { id: 8, start_time: "18:45", end_time: "19:55" },
  ],
  rooms: [],
  eventsByRoom: {},
  teachers: [],
  roomReports: {},
  campusEvents: [],
  modalContext: null,
  overlap: {
    p1: null,
    p2: null,
  },
};

// Full Theme Manager (Dark & Light Mode)
function initTheme() {
  const savedTheme = localStorage.getItem("uwed_theme") || (tg && tg.colorScheme ? tg.colorScheme : "dark");
  setThemeMode(savedTheme, false);
}

function setThemeMode(theme, save = true) {
  STATE.theme = theme;
  if (save) localStorage.setItem("uwed_theme", theme);
  document.documentElement.setAttribute("data-theme", theme);
  const btn = document.getElementById("themeToggleBtn");
  if (btn) btn.textContent = theme === "light" ? "☀️" : "🌙";
  const pDark = document.getElementById("profThemeDark");
  const pLight = document.getElementById("profThemeLight");
  if (pDark) pDark.classList.toggle("active", theme === "dark");
  if (pLight) pLight.classList.toggle("active", theme === "light");
}

function toggleTheme() {
  haptic("medium");
  const next = STATE.theme === "light" ? "dark" : "light";
  setThemeMode(next, true);
  trackEvent("toggle_theme", next);
}

function T() {
  return I18N[STATE.lang] || I18N.uz;
}

async function setLang(lang) {
  if (!I18N[lang]) return;
  haptic("light");
  STATE.lang = lang;
  localStorage.setItem("uwed_lang", lang);
  localStorage.setItem("uwed_lang_manual", "1");
  trackEvent("change_lang", lang);
  applyTranslations();

  // Re-fetch open modal in the newly chosen language so course titles translate immediately
  if (document.getElementById("detailModal").classList.contains("open") && STATE.modalContext) {
    if (STATE.modalContext.kind === "TEACHER" || STATE.modalContext.kind === "STUDENT") {
      try {
        const data = await api(`/api/uwed?action=events&lang=${encodeURIComponent(lang)}&type=${STATE.modalContext.kind}&id=${encodeURIComponent(STATE.modalContext.id)}`);
        if (Array.isArray(data.data)) {
          STATE.modalContext.events = data.data;
          renderModalContent();
        }
      } catch (_) {}
    } else if (STATE.modalContext.kind === "ROOM") {
      try {
        const rid = STATE.modalContext.id;
        const data = await api(`/api/uwed?action=batch_room_events&ids=${encodeURIComponent(rid)}&lang=${encodeURIComponent(lang)}`);
        if (data.success && data.events && Array.isArray(data.events[rid])) {
          STATE.eventsByRoom[rid] = data.events[rid];
          renderModalContent();
          renderRoomsTab();
        }
      } catch (_) {}
    }
  }
}

/** Labels written in index.html: Russian is the content, data-uz / data-en hold the rest. */
function translatePageLabels() {
  for (const el of document.querySelectorAll("[data-uz][data-en]")) {
    const field = "placeholder" in el ? "placeholder" : "textContent";
    if (el.dataset.ru === undefined) el.dataset.ru = el[field].trim();
    el[field] = el.dataset[STATE.lang];
  }
}

function applyTranslations() {
  translatePageLabels();
  const t = T();
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.textContent = v; };
  const setPh = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.placeholder = v; };
  const setHtml = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.innerHTML = v; };

  ["uz", "ru", "en"].forEach((l) => {
    const el = document.getElementById(`lang-${l}`);
    if (el) el.classList.toggle("active", STATE.lang === l);
  });

  setTxt("hdrTitle", t.hdrTitle);
  ["backFromRooms", "backFromTeachers", "backFromStudents", "backFromOverlap", "backFromEvents", "backFromMap", "backFromFeedback", "backFromMoodle", "backFromGpa", "backFromOpps", "backFromDocs", "backFromLf", "backFromProfile"].forEach((id) => {
    setTxt(id, t.backHome);
  });
  setTxt("liveBadgeText", t.liveSync);

  // Personalized Greeting & Quote in Hero Card
  const u = getCurrentUser();
  const firstName = u.first_name && u.first_name !== "WebUser" ? ` ${u.first_name}` : "";
  const greetMap = {
    uz: `Assalomu alaykum${firstName}! 👋`,
    ru: `Здравствуйте${firstName}! 👋`,
    en: `Welcome${firstName}! 👋`,
  };
  const quoteMap = {
    uz: (STATE.campusData && STATE.campusData.quote && STATE.campusData.quote.uz) || "«Imkoniyatlar muloqotdan boşlanadi.»",
    ru: (STATE.campusData && STATE.campusData.quote && STATE.campusData.quote.ru) || "«Возможности начинаются с общения.»",
    en: "«Opportunities begin with communication & knowledge.»",
  };
  const searchPhMap = {
    uz: "Xona, ustoz, talaba, bino yoki hujjat qidiring...",
    ru: "Поиск: кабинет, преподаватель, студент, корпус, устав...",
    en: "Search room, professor, student, building, or charter...",
  };
  setTxt("heroUserGreet", greetMap[STATE.lang] || greetMap.uz);
  setTxt("heroQuoteText", toNewUz(quoteMap[STATE.lang] || quoteMap.uz));
  setPh("heroGlobalSearchInput", searchPhMap[STATE.lang] || searchPhMap.uz);

  // Super-App Quick Grid (3x2) & Promo Banners
  const sqLabels = {
    uz: {
      mT: "Moodle JIDU", mS: "Dedlaynlar va baholar",
      gT: "GPA · HEMIS", gS: "Kalkulyator + student.uwed",
      mapT: "3D Xarita", mapS: "Binolar va bõş xonalar",
      dT: "Rahbariyat · Nizom", dS: "Rektorat va hujjatlar",
      oT: "Imkoniyatlar", oS: "Grant va stajirovkalar",
      lT: "Lost & Found", lS: "Topilma va kitob almaşiş",
      pbST: "Ta’lim · Moodle", pbSS: "Dedlaynlar, kurslar, HEMIS GPA",
      pbLT: "Almashinuv · Topilma", pbLS: "Kitob almashish va Lost&Found",
      psOT: "Xalqaro Grantlar va Almashinuv", psOS: "9 ta faol dastur — muddatni õtkazib yubormang",
    },
    ru: {
      mT: "Moodle УМЭД", mS: "Дедлайны, курсы и оценки",
      gT: "GPA · HEMIS", gS: "Калькулятор + student.uwed",
      mapT: "3D Карта УМЭД", mapS: "Корпуса и пустые кабинеты",
      dT: "Ректорат и Уставы", dS: "Руководство и документы",
      oT: "Возможности", oS: "Гранты, обмен, стажировки",
      lT: "Lost & Found", lS: "Находки и обмен книгами",
      pbST: "Учёба · Moodle", pbSS: "Дедлайны, оценки, HEMIS GPA",
      pbLT: "Обмен · Lost&Found", pbLS: "Обмен книгами и бюро находок",
      psOT: "Международные гранты и обмен", psOS: "9 активных программ — не пропустите дедлайн",
    },
    en: {
      mT: "Moodle UWED", mS: "Deadlines, courses & grades",
      gT: "GPA · HEMIS", gS: "Calculator + student.uwed",
      mapT: "3D Campus Map", mapS: "Buildings & live free rooms",
      dT: "Leadership & Docs", dS: "Rectorate & regulations",
      oT: "Opportunities", oS: "Grants & internships",
      lT: "Lost & Found", lS: "Lost items & book swap",
      pbST: "Studies · Moodle", pbSS: "Deadlines, courses, HEMIS GPA",
      pbLT: "Book Swap · Lost&Found", pbLS: "Exchange books & lost items",
      psOT: "International Grants & Exchange", psOS: "9 active programs — check upcoming deadlines",
    },
  }[STATE.lang] || {};
  setTxt("sqMoodleT", sqLabels.mT); setTxt("sqMoodleS", sqLabels.mS);
  setTxt("sqGpaT", sqLabels.gT); setTxt("sqGpaS", sqLabels.gS);
  setTxt("sqMapT", sqLabels.mapT); setTxt("sqMapS", sqLabels.mapS);
  setTxt("sqDocsT", sqLabels.dT); setTxt("sqDocsS", sqLabels.dS);
  setTxt("sqOppsT", sqLabels.oT); setTxt("sqOppsS", sqLabels.oS);
  setTxt("sqLfT", sqLabels.lT); setTxt("sqLfS", sqLabels.lS);
  setTxt("pbStudyTitle", sqLabels.pbST); setTxt("pbStudySub", sqLabels.pbSS);
  setTxt("pbLfTitle", sqLabels.pbLT); setTxt("pbLfSub", sqLabels.pbLS);
  setTxt("psOppsTitle", sqLabels.psOT); setTxt("psOppsSub", sqLabels.psOS);

  // Home Hub
  setTxt("heroFreeLabel", t.heroFreeLbl);
  setTxt("heroSubText", t.heroSub);
  setTxt("heroCtaText", t.heroCta);
  setTxt("secBlocksTitle", t.secBlocks);
  setTxt("secMapLink", t.secMapLink);
  setTxt("homeBlkAName", t.blockA);
  setTxt("homeBlkBName", t.blockB);
  setTxt("homeBlkDName", t.blockD);
  setTxt("homeBlkAFloors", t.floorsRange(4));
  setTxt("homeBlkBFloors", t.floorsRange(7));
  setTxt("homeBlkDFloors", t.floorsRange(4));
  setTxt("secSectionsTitle", t.secSections);
  setTxt("bentoRoomsTitle", t.bentoRoomsT);
  setTxt("bentoRoomsDesc", t.bentoRoomsD);
  setTxt("bentoExamsTitle", t.bentoExamsT);
  setTxt("bentoExamsDesc", t.bentoExamsD);
  setTxt("bentoEventsTitle", t.bentoEventsT);
  setTxt("bentoEventsDesc", t.bentoEventsD);
  setTxt("bentoTeachersTitle", t.bentoTeachersT);
  setTxt("bentoTeachersDesc", t.bentoTeachersD);
  setTxt("bentoStudentsTitle", t.bentoStudentsT);
  setTxt("bentoStudentsDesc", t.bentoStudentsD);
  setTxt("bentoOverlapTitle", t.bentoOverlapT);
  setTxt("bentoOverlapDesc", t.bentoOverlapD);
  setTxt("bentoFeedbackTitle", t.bentoFeedbackT);
  setTxt("bentoFeedbackDesc", t.bentoFeedbackD);

  // Rooms & Map
  setTxt("lblBuilding", t.building);
  setTxt("btnBlkAll", t.allBlocks);
  setTxt("btnBlkA", t.blockA);
  setTxt("btnBlkB", t.blockB);
  setTxt("btnBlkD", t.blockD);
  setTxt("lblFloor", t.floor);
  setTxt("lblDaySlot", t.daySlot);
  setTxt("btnNow", t.now);
  setTxt("btnNowMap", t.now);
  setTxt("fltFreeOnly", t.onlyFree);
  setTxt("fltAllRooms", t.allRooms);
  setTxt("teachingFilterToggle", STATE.includeOffices ? t.withOffices : t.onlyTeaching);
  setPh("roomSearchInput", t.roomSearchPh);

  // Bottom Nav
  setTxt("navLblHome", t.navHome);
  setTxt("navLblRooms", t.navRooms);
  setTxt("navLblEvents", t.navEvents);
  setTxt("navLblTeachers", t.navTeachers);
  setTxt("navLblStudents", t.navStudents);
  setTxt("navLblProfile", t.navProfile);
  setTxt("navLblOverlap", t.navOverlap);

  // Teachers, Students, Overlap, Events
  setTxt("lblTeacherSearch", t.teacherSearchLbl);
  setPh("teacherSearchInput", t.teacherSearchPh);
  setTxt("lblStudentSearch", t.studentSearchLbl);
  setPh("studentSearchInput", t.studentSearchPh);
  setHtml("studentHint", t.studentHint);
  setTxt("lblMapTitle", t.mapTitle);
  setTxt("ovTitle", t.ovTitle);
  setTxt("ovSub", t.ovSub);
  setTxt("ovLblP1", t.ovLblP1);
  setTxt("ovLblP2", t.ovLblP2);
  setPh("ovSearch1", t.ovSearchPh);
  setPh("ovSearch2", t.ovSearchPh);
  setTxt("lblEventsFilter", t.evFilterHdr);
  setTxt("btnToggleAddEvent", t.evAddBtn);
  setTxt("evCatAll", t.evCatAll);
  setTxt("evCatDip", t.evCatDip);
  setTxt("evCatClubs", t.evCatClubs);
  setTxt("evCatCareer", t.evCatCareer);
  setTxt("evCatCampus", t.evCatCampus);
  setTxt("addEvHdr", t.addEvHdr);
  setTxt("addEvSub", t.addEvSub);
  setPh("evTitleInput", t.evTitlePh);
  setPh("evLocInput", t.evLocPh);
  setPh("evLinkInput", t.evLinkPh);
  setPh("evDescInput", t.evDescPh);
  setTxt("evSubmitBtn", t.evSubmitBtn);
  setTxt("lblBotExport", t.botExportLbl);
  setTxt("btnDlDaily", t.dlDaily);
  setTxt("btnDlWeekly", t.dlWeekly);
  setTxt("btnDlMonthly", t.dlMonthly);

  // Feedback
  setTxt("fbTitle", t.fbTitle);
  setTxt("fbSubtitle", t.fbSubtitle);
  setTxt("fbCatLbl", t.fbCatLbl);
  setTxt("myTicketsTitle", t.myTicketsTitle);
  setTxt("fbRateLbl", t.fbRateLbl);
  setTxt("fbPhoneLbl", t.fbPhoneLbl);
  setTxt("fbMsgLbl", t.fbMsgLbl);
  setPh("fbMessageInput", t.fbMsgPh);
  setTxt("fbSubmitBtn", t.fbSubmit);

  // Map 3D and Walking
  setTxt("lblIsoTitle", t.lblIsoTitle);
  setTxt("isoBlkBtnB", t.isoBlkBtnB);
  setTxt("isoBlkBtnA", t.isoBlkBtnA);
  setTxt("isoBlkBtnD", t.isoBlkBtnD);
  setTxt("lblWalkTitle", t.lblWalkTitle);
  setTxt("walkChipA", t.walkChipA);
  setTxt("walkChipB", t.walkChipB);
  setTxt("walkChipD", t.walkChipD);
  setTxt("walkChipEco", t.walkChipEco);
  setTxt("walkChipSok", t.walkChipSok);
  setTxt("btnSatToggle", t.btnSatToggle);

  // Events
  setTxt("lblEventSort", t.lblEventSort);
  setTxt("evSortDate", t.evSortDate);
  setTxt("evSortNew", t.evSortNew);
  setTxt("evSortAttending", t.evSortAttending);
  setTxt("btnEventsMore", t.btnEventsMore);
  setTxt("evAutoSyncNote", t.evAutoSyncNote);
  setTxt("evOptDip", t.evOptDip);
  setTxt("evOptClubs", t.evOptClubs);
  setTxt("evOptCareer", t.evOptCareer);
  setTxt("evOptCampus", t.evOptCampus);

  // Feedback
  setTxt("shareTgContactBtn", t.shareTgContactBtn);

  // Moodle
  setTxt("btnMoodleLogout", t.btnMoodleLogout);
  setTxt("mdlLoginTitle", t.mdlLoginTitle);
  setTxt("mdlLoginSub", t.mdlLoginSub);
  setTxt("mdlPrivacyNote", t.mdlPrivacyNote);
  setTxt("mdlConnectBtn", t.mdlConnectBtn);
  setTxt("btnMoodleRefresh", t.btnMoodleRefresh);
  setTxt("mdlTabDeadlines", t.mdlTabDeadlines);
  setTxt("mdlTabGrades", t.mdlTabGrades);
  setTxt("mdlTabCourses", t.mdlTabCourses);
  setPh("mdlUserInp", t.mdlUserInp);
  setPh("mdlPassInp", t.mdlPassInp);

  // GPA
  setTxt("btnGpaSyncSched", t.btnGpaSyncSched);
  setTxt("btnGpaHemis", t.btnGpaHemis);
  setTxt("hemisBannerTitle", t.hemisBannerTitle);
  setTxt("hemisBannerSub", t.hemisBannerSub);
  setTxt("hemisFetchBtn", t.hemisFetchBtn);
  setTxt("gpaMainLbl", t.gpaMainLbl);
  setTxt("btnGpaRefreshCourses", t.btnGpaRefreshCourses);
  setTxt("btnGpaHemisImport", t.btnGpaHemisImport);
  setTxt("gpaCurriculumTitle", t.gpaCurriculumTitle);
  setTxt("gpaCurriculumSub", t.gpaCurriculumSub);
  setTxt("gpaFormulaTitle", t.gpaFormulaTitle);
  setTxt("gpaScaleAlo", t.gpaScaleAlo);
  setTxt("gpaScaleGood", t.gpaScaleGood);
  setTxt("gpaScaleWarn", t.gpaScaleWarn);
  setTxt("gpaScaleFail", t.gpaScaleFail);

  // Opportunities
  setTxt("oppsHdrTitle", t.oppsHdrTitle);
  setTxt("oppsHdrSub", t.oppsHdrSub);

  // Documents
  setTxt("docsSubLead", t.docsSubLead);
  setTxt("docsSubRules", t.docsSubRules);

  // Lost & Found
  setTxt("btnLfNewPost", t.btnLfNewPost);
  setTxt("lfNewPostTitle", t.lfNewPostTitle);
  setTxt("lfOptLost", t.lfOptLost);
  setTxt("lfOptFound", t.lfOptFound);
  setTxt("lfOptEx", t.lfOptEx);
  setTxt("lfNewPostSubmit", t.lfNewPostSubmit);
  setTxt("lfFltAll", t.lfFltAll);
  setTxt("lfFltLost", t.lfFltLost);
  setTxt("lfFltFound", t.lfFltFound);
  setTxt("lfFltEx", t.lfFltEx);

  // Profile
  setTxt("profLblPinned", t.profLblPinned);
  setTxt("profLblGpa", t.profLblGpa);
  setTxt("profPrefsTitle", t.profPrefsTitle);
  setTxt("profThemeTitle", t.profThemeTitle);
  setTxt("profThemeSub", t.profThemeSub);
  setTxt("profThemeDark", t.profThemeDark);
  setTxt("profThemeLight", t.profThemeLight);
  setTxt("profLangTitle", t.profLangTitle);
  setTxt("profLangSub", t.profLangSub);
  setTxt("profSecTitle", t.profSecTitle);
  setTxt("profSecSub", t.profSecSub);
  setTxt("profSecActiveBadge", t.profSecActiveBadge);
  setTxt("profSavedEvTitle", t.profSavedEvTitle);
  setTxt("profResetBtn", t.profResetBtn);


  const cur = detectCurrentSlotAndDay();
  setTxt("clockStatus", cur.label);
  setTxt("heroTimeBadge", `LIVE • ${cur.label}`);

  if (STATE.building !== "ALL") renderFloorPills();
  renderDayAndSlotChips();
  renderSavedProfileBanner();
  try { renderHomeDashboard(); } catch (e) { console.error("renderHomeDashboard error:", e); }
  try { renderRoomsTab(); } catch (e) { console.error("renderRoomsTab error:", e); }
  try { renderEventsTab(); } catch (e) { console.error("renderEventsTab error:", e); }
  try { renderOverlapOutput(); } catch (e) { console.error("renderOverlapOutput error:", e); }
  const tInput = document.getElementById("teacherSearchInput");
  if (tInput) renderTeachersList(tInput.value || "");
  const sInput = document.getElementById("studentSearchInput");
  if (sInput && !(sInput.value || "").trim()) {
    renderStudentsDefault();
  }
  if (STATE.tab === "map") {
    renderMapTab();
    renderIsometricFloorExplorer();
    showWalkingRoute(STATE.walkingTarget || "A");
  }
  if (STATE.tab === "opps") renderOppsTab();
  if (STATE.tab === "docs") renderDocsTab();
  if (STATE.tab === "gpa") renderGpaTab();
  if (STATE.tab === "profile") renderProfileTab();
  if (STATE.tab === "lf") renderLfItems();
  if (STATE.tab === "feedback") { renderFbCategories(); renderMyTickets(); }
  if (STATE.tab === "moodle") {
    const saved = localStorage.getItem("uwed_moodle_cache");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.ok) renderMoodleDashboard(parsed);
      } catch (_) {}
    }
  }
  const detModal = document.getElementById("detailModal");
  if (detModal && detModal.classList.contains("open")) {
    renderModalContent();
  }
}
