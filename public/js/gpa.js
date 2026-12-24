/* ─── OFFICIAL GPA CALCULATOR (STRICT CURRICULUM ONLY) ─── */
// Older versions started with five made-up subjects; drop them if they are still saved.
const isSampleGpa = (list) => list.length > 0 && list.every((r) => ["IR-101", "IL-201", "DP-202", "DN-301", "EN-401"].includes(r.code));
let gpaSubjects = readJson("uwed_official_gpa_subjects", []);
if (!Array.isArray(gpaSubjects) || isSampleGpa(gpaSubjects)) {
  gpaSubjects = [];
  localStorage.removeItem("uwed_hemis_gpa_val");
}

const saveGpaState = () => saveJson("uwed_official_gpa_subjects", gpaSubjects);

async function loadOfficialGpaFromSchedule() {
  haptic("medium");
  const t = T();
  const stEl = document.getElementById("gpaSummaryMeta");
  if (stEl) stEl.textContent = t.searching || "Yuklanmoqda...";

  const pin = readPin();
  if (!pin) {
    showToast(inLang("Сначала закрепите своё расписание", "Avval jadvalingizni biriktiring", "Pin your timetable first"));
    return renderGpaTab();
  }
  const { events, live } = await loadPersonSchedule(pin.kind, pin.id);
  const courses = [];
  for (const e of events) {
    const name = e.title || e.lesson_name;
    // The score stays empty: only the student knows it.
    if (name && !courses.some((c) => c.name === name)) courses.push({ name, credit: 4, score: "", code: e.code || "" });
  }
  if (!courses.length) {
    showToast(live ? inLang("На этой неделе занятий нет", "Bu hafta darslar yõq", "No classes this week") : inLang("⚠️ Расписание не загрузилось", "⚠️ Jadval yuklanmadi", "⚠️ The timetable did not load"));
    return renderGpaTab();
  }

  gpaSubjects = courses;
  saveGpaState();
  renderGpaTab();
  trackEvent("sync_gpa_schedule", courses.length);
}

function renderGpaTab() {
  const t = T();
  const box = document.getElementById("gpaRowsContainer");
  if (!box) return;
  const countEl = document.getElementById("gpaCourseCountBadge");
  if (countEl) countEl.textContent = t.gpaCoursesCount ? t.gpaCoursesCount(gpaSubjects.length) : `${gpaSubjects.length} ta fan`;

  if (!gpaSubjects.length) {
    box.innerHTML = `<div class="empty-msg">${inLang("Предметов пока нет. Войдите в HEMIS или загрузите предметы из своего расписания.", "Hozirça fanlar yõq. HEMISga kiring yoki fanlarni jadvalingizdan yuklang.", "No subjects yet. Sign in to HEMIS or load them from your timetable.")}</div>`;
  } else box.innerHTML = gpaSubjects
    .map((r, i) => {
      const sc = Math.max(0, Math.min(100, Number(r.score) || 0));
      const gradeBadgeColor = sc >= 90 ? "#34d399" : sc >= 70 ? "#38bdf8" : sc >= 60 ? "#fbbf24" : "#fb7185";
      const gradeBadgeBg = sc >= 90 ? "rgba(16,185,129,0.18)" : sc >= 70 ? "rgba(56,189,248,0.18)" : sc >= 60 ? "rgba(245,158,11,0.18)" : "rgba(244,63,94,0.18)";
      const gradeText = r.score === "" || r.score == null ? "—" : t.gpaGradeText ? t.gpaGradeText(sc) : (sc >= 90 ? "5 (A'lo)" : sc >= 70 ? "4 (Yaxshi)" : sc >= 60 ? "3 (Qoniqarli)" : "0 (Qarz)");

      return `
        <div class="panel" style="margin-bottom:8px; padding:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div style="min-width:0; flex:1;">
              <div style="font-size:13.5px; font-weight:800; color:var(--text);">${esc(toNewUz(r.name))}</div>
              ${r.code ? `<div style="font-size:10.5px; color:#38bdf8; font-weight:700; margin-top:2px;">${esc(r.code)}</div>` : ""}
            </div>
            <span style="font-size:11.5px; font-weight:800; padding:4px 9px; border-radius:8px; background:${gradeBadgeBg}; color:${gradeBadgeColor}; white-space:nowrap;">
              ${esc(gradeText)}
            </span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div style="display:flex; gap:5px; align-items:center;">
              <span style="font-size:11px; color:var(--text-muted); margin-right:4px;">${t.gpaCreditLbl || "Kredit:"}</span>
              ${[2, 4, 6]
                .map(
                  (c) =>
                    `<button class="pill pill-sm ${Number(r.credit) === c ? "active" : ""}" style="padding:4px 9px;" onclick="updateGpaRow(${i}, 'credit', ${c});renderGpaTab()">${c}</button>`
                )
                .join("")}
            </div>
            <div style="display:flex; align-items:center; gap:6px;">
              <span style="font-size:11px; color:var(--text-muted);">${t.gpaScoreLbl || "Ball:"}</span>
              <input type="number" min="0" max="100" class="search-input" style="width:70px; padding:6px 8px; text-align:center; font-weight:800;" value="${esc(r.score)}" oninput="updateGpaRow(${i}, 'score', this.value)" />
            </div>
          </div>
        </div>`;
    })
    .join("");
  recalcGpaSummary();
  safely("renderHemisCabinetPanes", renderHemisCabinetPanes);
}

function updateGpaRow(idx, field, val) {
  if (!gpaSubjects[idx]) return;
  gpaSubjects[idx][field] = val === "" ? "" : Number(val);
  if (field === "score") localStorage.setItem("uwed_gpa_source", "manual"); // the next Moodle sync must not undo it
  saveGpaState();
  recalcGpaSummary();
  safely("renderHemisCabinetPanes", renderHemisCabinetPanes);
}

function recalcGpaSummary() {
  const t = T();
  let sumKG = 0, sumKU = 0, sumK = 0;
  gpaSubjects.forEach((r) => {
    if (r.score === "" || r.score === null || isNaN(Number(r.score))) return;
    const u = Math.max(0, Math.min(100, Number(r.score)));
    const g = u >= 90 ? 5.0 : u >= 70 ? 4.0 : u >= 60 ? 3.0 : 0.0;
    const k = Number(r.credit) || 4;
    sumKG += k * g;
    sumKU += k * u;
    sumK += k;
  });
  const gpaNum = sumK ? (sumKG / sumK) : 0;
  const gpa = gpaNum.toFixed(2);
  const gpa4 = sumK ? ((gpaNum / 5.0) * 4.0).toFixed(2) : "0.00";
  const avg = sumK ? (sumKU / sumK).toFixed(1) : "0";
  const valEl = document.getElementById("gpaCalculatedVal");
  const scale4El = document.getElementById("gpaScale4Val");
  const metaEl = document.getElementById("gpaSummaryMeta");
  const periodEl = document.getElementById("gpaPeriodBadge");
  const badgeWrap = document.getElementById("gpaHonorBadgeWrap");
  if (valEl) valEl.textContent = sumK ? gpa : "—";
  if (scale4El) scale4El.textContent = sumK ? `/ 5.0  (≈ ${gpa4} / 4.0)` : "";
  if (metaEl) metaEl.textContent = t.gpaSummaryMetaText ? t.gpaSummaryMetaText(sumK, Number(avg)) : `Jami kredit: ${sumK} · O'rtacha ball: ${avg} / 100`;

  // Show explicit Academic Period / Semester & Official HEMIS GPA if available
  if (periodEl) {
    const periodTxt = localStorage.getItem("uwed_gpa_period") || (inLang("Текущий семестр (расчётный)", "Joriy semestr (hisobiy)", "Current semester (estimate)"));
    const hemisOfficial = localStorage.getItem("uwed_hemis_official_gpa");
    periodEl.textContent = hemisOfficial
      ? `📅 ${periodTxt} · 🏛 HEMIS GPA: ${hemisOfficial}`
      : `📅 ${periodTxt}`;
  }
  if (sumK) localStorage.setItem("uwed_hemis_gpa_val", gpa);
  else localStorage.removeItem("uwed_hemis_gpa_val");

  // Render HEMIS per-semester history if stored
  const histBox = document.getElementById("gpaHemisHistoryBox");
  if (histBox) {
    try {
      const hist = JSON.parse(localStorage.getItem("uwed_hemis_gpa_history") || "[]");
      if (Array.isArray(hist) && hist.length) {
        histBox.style.display = "block";
        histBox.innerHTML =
          `<div style="font-size:12px; font-weight:800; color:#38bdf8; margin-bottom:8px;">🏛 ${inLang("Официальная история GPA из HEMIS по периодам", "HEMIS rasmiy GPA tarixi (davrlar bõyiça)", "Official GPA history from HEMIS")}</div>` +
          hist
            .map(
              (h) => `
              <div style="display:flex; justify-content:space-between; align-items:center; padding:7px 10px; border-radius:10px; background:var(--bg-elevated); margin-bottom:5px; font-size:12px;">
                <div>
                  <div style="font-weight:800; color:var(--text);">${esc(h.year || "—")} ${esc(h.level ? `· ${h.level}` : "")}</div>
                  <div style="font-size:11px; color:var(--text-muted);">${esc(h.credits ? `${h.credits} kr.` : "")} ${esc(h.subjects ? `· ${h.subjects} ${inLang("предм.", "fan", "subjects")}` : "")}</div>
                </div>
                <span style="font-size:14px; font-weight:800; color:#34d399;">${esc(h.gpa != null ? Number(h.gpa).toFixed(2) : "—")}</span>
              </div>`
            )
            .join("");
      } else {
        histBox.style.display = "none";
      }
    } catch (_) {
      histBox.style.display = "none";
    }
  }

  // Render HEMIS Semester Switcher pills if multiple semesters cached
  const semBar = document.getElementById("gpaHemisSemesterBar");
  if (semBar) {
    try {
      const sems = JSON.parse(localStorage.getItem("uwed_hemis_semesters") || "[]");
      const curSemCode = localStorage.getItem("uwed_hemis_cur_sem") || "";
      if (Array.isArray(sems) && sems.length > 1) {
        semBar.style.display = "flex";
        semBar.innerHTML = sems
          .map((s) => {
            const act = String(s.code) === String(curSemCode) ? "active" : "";
            const safeName = String(s.name || s.code);
            return `<button class="pill pill-sm ${act}" onclick="switchHemisSemester(${jsArg(s.code)},${jsArg(safeName)})">${esc(s.name || s.code)}${esc(s.year ? ` · ${s.year}` : "")}</button>`;
          })
          .join("");
      } else {
        semBar.style.display = "none";
      }
    } catch (_) {
      semBar.style.display = "none";
    }
  }

  // Render HEMIS Exams / Midterms & Contract status if available
  const extrasBox = document.getElementById("gpaHemisExtrasBox");
  if (extrasBox) {
    try {
      const hp = JSON.parse(localStorage.getItem("uwed_hemis_profile") || "null");
      const exams = (hp && Array.isArray(hp.exams) ? hp.exams : []) || [];
      const contract = (hp && hp.contract) || null;
      let exHtml = "";
      if (exams.length) {
        exHtml += `<div style="font-size:12px; font-weight:800; color:#34d399; margin-bottom:6px;">📝 ${inLang("Экзамены и мидтермы (HEMIS)", "Imtihonlar va nazoratlar (HEMIS)", "Exams and midterms (HEMIS)")} (${exams.length})</div>`;
        exHtml += exams
          .slice(0, 8)
          .map(
            (ex) => `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 10px; border-radius:10px; background:var(--bg-elevated); margin-bottom:5px; font-size:12px;">
              <div style="min-width:0; flex:1;">
                <div style="font-weight:700; color:var(--text);">${esc(toNewUz(ex.subject || "—"))}</div>
                <div style="font-size:11px; color:var(--text-muted);">${esc([ex.type || ex.exam_type, ex.room || ex.auditorium, ex.teacher].filter(Boolean).join(" · "))}</div>
              </div>
              <div style="text-align:right; flex-shrink:0; font-size:11px; font-weight:800; color:#38bdf8;">${esc(ex.date || "")}<br/>${esc(ex.time || "")}</div>
            </div>`
          )
          .join("");
      }
      const cTotal = contract ? (contract.total ?? contract.summa) : null;
      if (contract && (cTotal || contract.paid || contract.edu_year)) {
        const fmtNum = (n) => (n != null && !isNaN(Number(n)) ? Number(n).toLocaleString("ru-RU") : "—");
        exHtml += `
          <div style="margin-top:${exams.length ? "10px" : "0"}; padding:9px 11px; border-radius:10px; background:rgba(56,189,248,0.08); border:1px solid rgba(56,189,248,0.22); font-size:12px;">
            <div style="font-weight:800; color:#38bdf8; margin-bottom:4px;">💳 ${inLang("Контракт (HEMIS)", "Kontrakt (HEMIS)", "Contract (HEMIS)")}${esc(contract.edu_year ? ` · ${contract.edu_year}` : "")}</div>
            <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px; color:var(--text-sec);">
              <span>${inLang("Сумма", "Summa", "Total")}: <b style="color:var(--text);">${fmtNum(cTotal)}</b></span>
              <span>${inLang("Оплачено", "Tõlangan", "Paid")}: <b style="color:#34d399;">${fmtNum(contract.paid)}</b></span>
              ${contract.debt ? `<span>${inLang("Долг", "Qarz", "Debt")}: <b style="color:#fb7185;">${fmtNum(contract.debt)}</b></span>` : ""}
            </div>
          </div>`;
      }
      if (exHtml) {
        extrasBox.style.display = "block";
        extrasBox.innerHTML = exHtml;
      } else {
        extrasBox.style.display = "none";
      }
    } catch (_) {
      extrasBox.style.display = "none";
    }
  }

  if (badgeWrap) {
    if (gpaNum >= 4.90) {
      badgeWrap.innerHTML = `<span class="gpa-honor-badge honor-alo">${esc(t.gpaHonorAlo || "🌟 A'lochi (Stipendiya 5.0)")}</span>`;
    } else if (gpaNum >= 4.00) {
      badgeWrap.innerHTML = `<span class="gpa-honor-badge honor-good">${esc(t.gpaHonorGood || "🎖 Yaxshi (Stipendiya 4.0+)")}</span>`;
    } else if (gpaNum >= 3.00) {
      badgeWrap.innerHTML = `<span class="gpa-honor-badge honor-warn">${t.gpaHonorWarn || "📘 Qoniqarli"}</span>`;
    } else {
      badgeWrap.innerHTML = `<span class="gpa-honor-badge honor-warn" style="color:#fb7185; border-color:#fb7185;">${esc(t.gpaHonorFail || "⚠️ Akademik qarz (<60 ball)")}</span>`;
    }
  }
  const profGpa = document.getElementById("profGpaVal");
  if (profGpa) profGpa.textContent = sumK ? `${gpa} / 5.0` : "—";
}

function toggleHemisImportBox() {
  haptic("light");
  const box = document.getElementById("hemisImportBox");
  if (box) box.style.display = box.style.display === "none" ? "block" : "none";
}

async function importFromHemis() {
  haptic("medium");
  const login = (document.getElementById("hemisLoginInp").value || "").trim();
  const password = document.getElementById("hemisPassInp").value || "";
  const stEl = document.getElementById("hemisStatusMsg");
  if (!login || !password) {
    stEl.textContent = "Login va parolni kiriting!";
    return;
  }
  stEl.textContent = inLang("⏳ Подключаемся к student.uwed.uz…", "⏳ student.uwed.uz bilan ulanmoqda…", "⏳ Connecting to student.uwed.uz…");

  try {
    const loginRes = await fetch("https://student.uwed.uz/rest/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ login, password }),
    }).then((r) => r.json());
    const tok = loginRes && loginRes.data && loginRes.data.token;
    if (tok) {
      const sems = await fetch("https://student.uwed.uz/rest/v1/education/semesters", {
        headers: { Authorization: "Bearer " + tok },
      }).then((r) => r.json());
      const sList = (sems && sems.data) || [];
      const cur = sList.find((x) => x.current) || sList[sList.length - 1] || {};
      const semCode = cur.code || cur.id || "";
      const subjRes = await fetch(
        `https://student.uwed.uz/rest/v1/education/subject-list${semCode ? `?semester=${semCode}` : ""}`,
        { headers: { Authorization: "Bearer " + tok } }
      ).then((r) => r.json());
      const items = (subjRes && subjRes.data) || [];
      if (items.length) {
        gpaSubjects = items.map((s) => ({
          name: (s.curriculumSubject && s.curriculumSubject.subject && s.curriculumSubject.subject.name) || "Fan",
          credit: Number((s.curriculumSubject && s.curriculumSubject.credit) || 4),
          score: Number(s.overallScore && s.overallScore.grade) || "", // 0 means "not graded yet"
          code: (s.curriculumSubject && s.curriculumSubject.subject && s.curriculumSubject.subject.code) || "",
        }));
        localStorage.setItem("uwed_gpa_source", "hemis");
        saveGpaState();
        renderGpaTab();
        stEl.textContent = inLang(`✅ Загружено предметов: ${items.length}`, `✅ ${items.length} ta fan yuklandi`, `✅ Subjects loaded: ${items.length}`);
        document.getElementById("hemisPassInp").value = "";
        return;
      }
    }
  } catch (e) {
    console.warn("direct HEMIS request failed, asking the server:", e);
  }

  try {
    const res = await api("/api/uwed?action=hemis_login", { body: { login, password } });
    document.getElementById("hemisPassInp").value = "";
    if (res && res.ok && Array.isArray(res.subjects) && res.subjects.length) {
      localStorage.setItem("uwed_hemis_login_id", login);
      const pLabel = applyHemisResponse(res);
      const box = document.getElementById("hemisImportBox");
      if (box) box.style.display = "none";
      const attNote = res.attendance && res.attendance.total_hours ? ` · NB: ${res.attendance.total_hours}` : "";
      stEl.textContent = inLang(`✅ Загружено предметов: ${res.subjects.length} (${pLabel}${attNote})`, `✅ ${res.subjects.length} ta fan yuklandi (${pLabel}${attNote})`, `✅ Subjects loaded: ${res.subjects.length} (${pLabel}${attNote})`);
    } else {
      stEl.textContent = inLang("ℹ️ student.uwed.uz открывается только из Узбекистана и без VPN.", "ℹ️ student.uwed.uz faqat Õzbekiston tarmoğidan, VPNsiz oçiladi.", "ℹ️ student.uwed.uz only opens from Uzbekistan without a VPN.");
    }
  } catch (_) {
    stEl.textContent = inLang("❌ Не удалось подключиться.", "❌ Ulanişda xatolik.", "❌ Could not connect.");
  }
}

function applyHemisResponse(res) {
  gpaSubjects = res.subjects || gpaSubjects;
  localStorage.setItem("uwed_gpa_source", "hemis");
  const pLabel = [res.education_year, res.semester_name || (res.semester ? inLang(`${res.semester}-й семестр`, `${res.semester}-semestr`, `Semester ${res.semester}`) : "")].filter(Boolean).join(" · ") || "HEMIS";
  localStorage.setItem("uwed_gpa_period", pLabel);
  if (res.gpa != null) localStorage.setItem("uwed_hemis_official_gpa", String(res.gpa));
  if (Array.isArray(res.gpa_list) && res.gpa_list.length) {
    localStorage.setItem("uwed_hemis_gpa_history", JSON.stringify(res.gpa_list));
  }
  if (res.token) localStorage.setItem("uwed_hemis_token", res.token);
  if (Array.isArray(res.semesters) && res.semesters.length) {
    localStorage.setItem("uwed_hemis_semesters", JSON.stringify(res.semesters));
  }
  if (res.semester) localStorage.setItem("uwed_hemis_cur_sem", String(res.semester));
  const fullProfile = {
    ...(res.me || {}),
    attendance: res.attendance || null,
    exams: Array.isArray(res.exams) ? res.exams : [],
    contract: res.contract || null,
    documents: Array.isArray(res.documents) ? res.documents : [],
    performance: Array.isArray(res.performance) ? res.performance : [],
    updated_at: new Date().toISOString(),
  };
  localStorage.setItem("uwed_hemis_profile", JSON.stringify(fullProfile));
  if (res.me) {
    safely("autoLinkStudentFromMoodle", () => autoLinkStudentFromMoodle(res.me.full_name, res.me.group));
    safely("syncHemisToBot", () => syncHemisToBot(res, pLabel));
  }
  saveGpaState();
  renderGpaTab();
  safely("renderHomeDashboard", renderHomeDashboard);
  safely("renderProfileTab", renderProfileTab);
  return pLabel;
}

async function refreshHemisSession() {
  haptic("medium");
  const token = localStorage.getItem("uwed_hemis_token");
  const stEl = document.getElementById("hemisRefreshStatus");
  if (!token) {
    toggleHemisImportBox();
    return;
  }
  if (stEl) stEl.textContent = inLang("⏳ Обновляем данные из student.uwed.uz...", "⏳ student.uwed.uz dan yangilanmoqda...", "⏳ Updating from student.uwed.uz...");
  try {
    const res = await api("/api/uwed?action=hemis_refresh", { body: { token, semester: localStorage.getItem("uwed_hemis_cur_sem") || "" } });
    if (res && res.ok) {
      applyHemisResponse(res);
      if (stEl) stEl.textContent = inLang("✅ Данные HEMIS обновлены!", "✅ HEMIS ma'lumotlari yangilandi!", "✅ HEMIS data updated!");
      showToast(inLang("✅ HEMIS обновлён!", "✅ HEMIS yangilandi!", "✅ HEMIS updated!"));
    } else {
      if (stEl) stEl.textContent = inLang("⚠️ Сессия HEMIS истекла — войдите заново.", "⚠️ HEMIS sessiyasi tugadi — qayta kiring.", "⚠️ HEMIS session expired. Please sign in again.");
      const box = document.getElementById("hemisImportBox");
      if (box) box.style.display = "block";
    }
  } catch (_) {
    if (stEl) stEl.textContent = inLang("⚠️ Ошибка сети (HEMIS работает без VPN в UZ).", "⚠️ Tarmoqda xatolik.", "⚠️ Network error (HEMIS works without a VPN in Uzbekistan).");
  }
}

function logoutHemis() {
  haptic("light");
  ["uwed_hemis_token", "uwed_hemis_profile", "uwed_hemis_official_gpa", "uwed_hemis_gpa_history", "uwed_hemis_semesters", "uwed_hemis_cur_sem"].forEach((k) => localStorage.removeItem(k));
  renderGpaTab();
  safely("renderProfileTab", renderProfileTab);
  showToast(inLang("Вы вышли из HEMIS", "HEMIS dan çiqdingiz", "Signed out of HEMIS"));
}

function switchHemisSubTab(sub) {
  haptic("light");
  ["gpa", "nb", "exams", "docs"].forEach((k) => {
    const cap = k.charAt(0).toUpperCase() + k.slice(1);
    const tabEl = document.getElementById(`hemisTab${cap}`);
    const paneEl = document.getElementById(`hemisPane${cap}`);
    if (tabEl) tabEl.classList.toggle("active", k === sub);
    if (paneEl) paneEl.style.display = k === sub ? "block" : "none";
  });
}

function renderHemisCabinetPanes() {
  let hp = null;
  hp = readJson("uwed_hemis_profile");
  const loginInp = document.getElementById("hemisLoginInp");
  const savedLogin = localStorage.getItem("uwed_hemis_login_id");
  if (loginInp && savedLogin && !loginInp.value) loginInp.value = savedLogin;

  const accCard = document.getElementById("hemisAccountCard");
  if (accCard) {
    if (hp && hp.full_name) {
      accCard.style.display = "block";
      const nEl = document.getElementById("hemisAccName");
      const mEl = document.getElementById("hemisAccMeta");
      if (nEl) nEl.textContent = `🏛 ${toNewUz(hp.full_name)}`;
      if (mEl) {
        mEl.textContent = [hp.group, hp.level, hp.payment_form, hp.faculty].filter(Boolean).join(" · ");
      }
    } else {
      accCard.style.display = "none";
    }
  }

  // Pane 2: Attendance (NB)
  const nbPane = document.getElementById("hemisPaneNb");
  if (nbPane) {
    const att = hp && hp.attendance;
    if (!att) {
      nbPane.innerHTML = `<div class="panel" style="text-align:center;padding:18px;"><div style="font-size:13px;color:var(--text-sec);margin-bottom:10px;">${inLang("Войдите в HEMIS, чтобы видеть посещаемость (NB) по всем предметам и датам.", "Barça fanlar va sanalar bõyiça NB ni kõriş uçun HEMIS ga kiring.", "Sign in to HEMIS to see absences (NB) by subject and date.")}</div><button class="btn-sm" onclick="toggleHemisImportBox()">📥 ${inLang("Войти в HEMIS", "HEMIS ga kiriş", "Sign in to HEMIS")}</button></div>`;
    } else {
      const recs = Array.isArray(att.records) ? att.records : [];
      const bySubj = new Map();
      for (const r of recs) {
        const sn = r.subject || (inLang("Предмет", "Fan", "Subject"));
        bySubj.set(sn, (bySubj.get(sn) || 0) + (Number(r.hours) || 2));
      }
      const subjRows = Array.from(bySubj.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([sn, hrs]) => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--border);font-size:12.5px;"><span style="color:var(--text);">${esc(toNewUz(sn))}</span><b style="color:${hrs >= 8 ? "#e11d48" : "#d97706"};">${hrs} ${inLang("ч.", "s.", "h")}</b></div>`)
        .join("");
      const recRows = recs
        .slice(0, 35)
        .map((r) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 9px;border-radius:10px;background:var(--bg-elevated);margin-bottom:5px;font-size:12px;">
            <div style="min-width:0;flex:1;">
              <div style="font-weight:700;color:var(--text);">${esc(toNewUz(r.subject || "—"))}</div>
              <div style="font-size:11px;color:var(--text-muted);">${esc([r.date, r.time, r.type, r.teacher].filter(Boolean).join(" · "))}</div>
            </div>
            <span style="font-size:11px;font-weight:800;padding:3px 7px;border-radius:6px;background:${r.excused ? "rgba(245,158,11,0.16)" : "rgba(244,63,94,0.16)"};color:${r.excused ? "#d97706" : "#e11d48"};">${esc(r.hours)}ч ${r.excused ? (inLang("Уваж.", "Sababli", "Excused")) : "NB"}</span>
          </div>`)
        .join("");
      nbPane.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px;">
          <div class="panel" style="margin:0;text-align:center;padding:10px;"><div style="font-size:20px;font-weight:800;color:var(--text);">${esc(att.total_hours || 0)}</div><div style="font-size:10.5px;color:var(--text-muted);">${inLang("Всего NB", "Jami NB", "Total NB")}</div></div>
          <div class="panel" style="margin:0;text-align:center;padding:10px;"><div style="font-size:20px;font-weight:800;color:#e11d48;">${esc(att.unexcused_hours || 0)}</div><div style="font-size:10.5px;color:var(--text-muted);">${inLang("Неуваж.", "Sababsiz", "Unexcused")}</div></div>
          <div class="panel" style="margin:0;text-align:center;padding:10px;"><div style="font-size:20px;font-weight:800;color:#059669;">${esc(att.excused_hours || 0)}</div><div style="font-size:10.5px;color:var(--text-muted);">${inLang("Уважит.", "Sababli", "Excused")}</div></div>
        </div>
        ${subjRows ? `<div class="panel" style="margin-bottom:10px;"><div style="font-size:12.5px;font-weight:800;margin-bottom:6px;">📚 ${inLang("Пропуски по предметам", "Fanlar bõyiça NB", "Absences by subject")}</div>${subjRows}</div>` : ""}
        <div class="panel"><div style="font-size:12.5px;font-weight:800;margin-bottom:8px;">📅 ${inLang("История пропусков", "NB tarixi", "Absence history")} (${recs.length})</div>${recRows || `<div style="font-size:12px;color:#059669;">🎉 ${inLang("Пропусков нет!", "NB yõq!", "No absences!")}</div>`}</div>`;
    }
  }

  // Pane 3: Exams
  const exPane = document.getElementById("hemisPaneExams");
  if (exPane) {
    const exams = (hp && Array.isArray(hp.exams) ? hp.exams : []) || [];
    exPane.innerHTML = exams.length
      ? `<div class="panel"><div style="font-size:13px;font-weight:800;margin-bottom:8px;">📝 ${inLang("Расписание экзаменов и мидтермов", "Imtihonlar jadvali", "Exam and midterm timetable")} (${exams.length})</div>${exams
          .map(
            (ex) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:var(--bg-elevated);margin-bottom:6px;font-size:12.5px;">
              <div style="min-width:0;flex:1;">
                <div style="font-weight:800;color:var(--text);">${esc(toNewUz(ex.subject || "—"))}</div>
                <div style="font-size:11px;color:var(--text-muted);">${esc([ex.type || ex.exam_type, ex.room || ex.auditorium ? `🚪 ${ex.room || ex.auditorium}` : "", ex.teacher].filter(Boolean).join(" · "))}</div>
              </div>
              <div style="text-align:right;flex-shrink:0;font-size:11.5px;font-weight:800;color:#0284c7;">${esc(ex.date || "—")}<br/>${esc(ex.time || "")}</div>
            </div>`
          )
          .join("")}</div>`
      : `<div class="panel" style="text-align:center;padding:18px;font-size:12.5px;color:var(--text-muted);">📝 ${inLang("Экзамены пока не назначены в HEMIS (или войдите в HEMIS).", "HEMIS da imtihonlar hali belgilanmagan.", "No exams in HEMIS yet (or sign in to HEMIS).")}</div>`;
  }

  // Pane 4: Contract & Documents
  const docPane = document.getElementById("hemisPaneDocs");
  if (docPane) {
    const c = hp && hp.contract;
    const docs = (hp && Array.isArray(hp.documents) ? hp.documents : []) || [];
    const fmtN = (n) => (n != null && !isNaN(Number(n)) ? Number(n).toLocaleString("ru-RU") : "—");
    const contractHtml = c
      ? `<div class="panel" style="margin-bottom:10px;border-color:rgba(2,132,199,0.35);">
          <div style="font-size:13px;font-weight:800;color:#0284c7;margin-bottom:8px;">💳 ${inLang("Контракт", "Kontrakt", "Contract")}${esc(c.edu_year ? ` · ${c.edu_year}` : "")}</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;text-align:center;">
            <div style="padding:8px;border-radius:9px;background:var(--bg-elevated);"><div style="font-size:12px;font-weight:800;">${esc(fmtN(c.total ?? c.summa))}</div><div style="font-size:10px;color:var(--text-muted);">${inLang("Сумма", "Summa", "Total")}</div></div>
            <div style="padding:8px;border-radius:9px;background:var(--bg-elevated);"><div style="font-size:12px;font-weight:800;color:#059669;">${esc(fmtN(c.paid))}</div><div style="font-size:10px;color:var(--text-muted);">${inLang("Оплачено", "Tõlangan", "Paid")}</div></div>
            <div style="padding:8px;border-radius:9px;background:var(--bg-elevated);"><div style="font-size:12px;font-weight:800;color:${c.debt ? "#e11d48" : "#059669"};">${esc(fmtN(c.debt))}</div><div style="font-size:10px;color:var(--text-muted);">${inLang("Долг", "Qarz", "Debt")}</div></div>
          </div>
          ${c.pdf_url ? `<a href="${safeHref(c.pdf_url)}" target="_blank" rel="noopener" class="btn-sm" style="display:block;text-align:center;margin-top:8px;text-decoration:none;">📄 ${inLang("Скачать договор PDF", "Şartnoma PDF", "Download contract PDF")}</a>` : ""}
        </div>`
      : `<div class="panel" style="margin-bottom:10px;font-size:12px;color:var(--text-muted);">💳 ${inLang("Данные контракта отсутствуют (возможно, грант или HEMIS не подключён).", "Kontrakt ma'lumotlari yõq.", "No contract data (you may have a grant, or HEMIS is not connected).")}</div>`;
    const docsHtml = docs.length
      ? `<div class="panel"><div style="font-size:13px;font-weight:800;margin-bottom:8px;">📄 ${inLang("Документы и приказы (HEMIS)", "Hujjatlar va buyruqlar", "Documents and orders (HEMIS)")} (${docs.length})</div>${docs
          .map(
            (d) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 9px;border-radius:10px;background:var(--bg-elevated);margin-bottom:5px;font-size:12px;">
              <div style="min-width:0;flex:1;">
                <div style="font-weight:700;color:var(--text);">${esc(toNewUz(d.name))}</div>
                <div style="font-size:11px;color:var(--text-muted);">${esc([d.type, d.number ? `#${d.number}` : "", d.date].filter(Boolean).join(" · "))}</div>
              </div>
              ${d.file ? `<a href="${safeHref(d.file)}" target="_blank" rel="noopener" class="btn-sm" style="text-decoration:none;">⬇️</a>` : ""}
            </div>`
          )
          .join("")}</div>`
      : `<div class="panel" style="font-size:12px;color:var(--text-muted);">📄 ${inLang("Официальных документов/приказов пока нет.", "Hujjatlar topilmadi.", "No official documents or orders yet.")}</div>`;
    docPane.innerHTML = contractHtml + docsHtml;
  }
}

async function syncHemisToBot(res, periodLabel) {
  const u = getCurrentUser();
  if (!u || !/^\d+$/.test(String(u.id || ""))) return;
  await api("/api/telemetry?action=sync_hemis", { body: {
    action: "sync_hemis",
    hemis: {
      full_name: (res.me && res.me.full_name) || "",
      student_id: (res.me && res.me.student_id) || "",
      group: (res.me && res.me.group) || "",
      faculty: (res.me && res.me.faculty) || "",
      level: (res.me && res.me.level) || "",
      gpa: res.gpa != null ? res.gpa : null,
      period: periodLabel || "",
      gpa_list: res.gpa_list || [],
      attendance: res.attendance || null,
      exams: res.exams || [],
      contract: res.contract || null,
      documents: res.documents || [],
      performance: res.performance || [],
      subjects: res.subjects || [],
    },
  } }).catch(() => {});
}

async function switchHemisSemester(semCode, semName) {
  haptic("light");
  const token = localStorage.getItem("uwed_hemis_token");
  if (!token) {
    showToast(inLang("Войдите в HEMIS ещё раз, чтобы переключить семестр.", "Semestrni almaştiriş uçun HEMIS ga qayta kiring.", "Sign in to HEMIS again to switch the semester."));
    return;
  }
  showToast(inLang(`⏳ Загружаем ${semName}...`, `⏳ ${semName} yuklanmoqda...`, `⏳ Loading ${semName}...`));
  try {
    const res = await api("/api/uwed?action=hemis_semester", { body: { token, semester: semCode } });
    if (res && res.ok && Array.isArray(res.subjects) && res.subjects.length) {
      gpaSubjects = res.subjects;
      localStorage.setItem("uwed_hemis_cur_sem", String(semCode));
      localStorage.setItem("uwed_gpa_period", semName || `${semCode}-semestr`);
      saveGpaState();
      renderGpaTab();
      showToast(`✅ ${semName} (${res.subjects.length})`);
    } else {
      showToast(inLang("Сессия HEMIS истекла — войдите снова в HEMIS Import.", "HEMIS sessiyasi tugadi — qayta kiring.", "HEMIS session expired. Please sign in again."));
    }
  } catch (_) {
    showToast(inLang("Ошибка загрузки семестра.", "Yuklaşda xatolik.", "Could not load the semester."));
  }
}
