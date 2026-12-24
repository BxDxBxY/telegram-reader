// ===== EXAM / SESSION CENTER =====
async function renderExamsTab() {
  const box = document.getElementById("examsListContainer");
  const isRu = STATE.lang === "ru";
  const t = T();
  STATE.examsType = STATE.examsType || "ALL";
  STATE.examsBld = STATE.examsBld || "ALL";
  STATE.examsDay = STATE.examsDay || "ALL";

  const dayWrap = document.getElementById("examsDayChips");
  if (dayWrap && !dayWrap.dataset.built) {
    let h = `<div class="pill pill-sm ${STATE.examsDay === "ALL" ? "active" : ""}" data-exday="ALL" onclick="setExamDay('ALL')">${isRu ? "Все дни" : (STATE.lang === "en" ? "All days" : "Barçasi")}</div>`;
    for (let d = 1; d <= 6; d++) h += `<div class="pill pill-sm" data-exday="${d}" onclick="setExamDay(${jsArg(d)})">${t.daysShort[d]}</div>`;
    dayWrap.innerHTML = h;
    dayWrap.dataset.built = "1";
  }

  if (!Array.isArray(STATE.examsData) || !STATE.examsData.length || STATE._examsStale) {
    if (box) box.innerHTML = `<div class="empty-msg" style="padding:16px;">⏳ ${inLang("Загрузка расписания сессии…", "Imtihon jadvali yuklanmoqda…", "Loading the exam timetable…")}</div>`;
    try {
      const res = await apiJson(`/api/uwed?action=specials&lang=${encodeURIComponent(STATE.lang)}`);
      STATE.examsData = res && Array.isArray(res.items) ? res.items : [];
      STATE._examsWeek = res && res.week;
      STATE._examsStale = false;
    } catch (_) {
      STATE.examsData = STATE.examsData || [];
    }
  }
  const wl = document.getElementById("examsWeekLbl");
  if (wl && STATE._examsWeek) wl.textContent = (isRu ? "Неделя с " : (STATE.lang === "en" ? "Week of " : "Hafta: ")) + STATE._examsWeek;
  renderExamsList();
}

function setExamType(x) {
  STATE.examsType = x;
  document.querySelectorAll("#examsTypeChips .pill").forEach((p) => p.classList.toggle("active", p.dataset.extype === x));
  renderExamsList();
}
function setExamBld(x) {
  STATE.examsBld = x;
  document.querySelectorAll("#examsBldChips .pill").forEach((p) => p.classList.toggle("active", p.dataset.exbld === x));
  renderExamsList();
}
function setExamDay(x) {
  STATE.examsDay = String(x);
  document.querySelectorAll("#examsDayChips .pill").forEach((p) => p.classList.toggle("active", p.dataset.exday === String(x)));
  renderExamsList();
}

function renderExamsList() {
  const box = document.getElementById("examsListContainer");
  if (!box) return;
  const isRu = STATE.lang === "ru";
  const t = T();
  const sEl = document.getElementById("examsSearch");
  const q = ((sEl && sEl.value) || "").trim().toLowerCase();

  let items = (STATE.examsData || []).slice();
  if (STATE.examsType && STATE.examsType !== "ALL") {
    if (STATE.examsType === "MIDTERM") items = items.filter((x) => /MIDTERM|FINAL|EXAM/.test(String(x.st).toUpperCase()));
    else items = items.filter((x) => String(x.st).toUpperCase() === STATE.examsType);
  }
  if (STATE.examsBld && STATE.examsBld !== "ALL") items = items.filter((x) => String(x.r || "").toUpperCase().startsWith(STATE.examsBld));
  if (STATE.examsDay && STATE.examsDay !== "ALL") items = items.filter((x) => Number(x.d) === Number(STATE.examsDay));
  if (q) items = items.filter((x) => [x.t, x.i, x.r, x.g, x.ty, x.ln].some((v) => String(v || "").toLowerCase().includes(q)));

  const cl = document.getElementById("examsCountLbl");
  if (cl) cl.textContent = String(items.length);

  if (!items.length) {
    box.innerHTML = `<div class="empty-msg" style="padding:16px;">${isRu ? "На выбранные фильтры ничего не найдено." : (STATE.lang === "en" ? "Nothing found for these filters." : "Topilmadi.")}</div>`;
    return;
  }

  const byDay = {};
  for (const x of items) (byDay[x.d] = byDay[x.d] || []).push(x);
  const days = Object.keys(byDay).map(Number).sort((a, b) => a - b);

  let html = "";
  for (const d of days) {
    const list = byDay[d].sort((a, b) => Number(a.s) - Number(b.s));
    html += `<div style="margin:14px 2px 7px; font-size:13px; font-weight:800; color:var(--text);">📅 ${(t.daysFull && t.daysFull[d]) || t.daysShort[d]} <span style="color:var(--text-muted); font-weight:600;">· ${list.length}</span></div>`;
    for (const x of list) {
      const slot = (STATE.slots || []).find((s) => Number(s.id) === Number(x.s)) || { start_time: "", end_time: "" };
      const k = classKind({ study_type: x.st, lesson_format: x.lf });
      const groups = String(x.g || "").replace(/"/g, "").split(/\s*,\s*/).filter(Boolean).join(", ");
      // Prefer a meaningful topic / exam name; skip generic lesson types and bare numbers.
      const GENERIC_TY = /^(PRACTICE|LECTURE|SEMINAR|LABORATORY|LAB|ONLINE|OFFLINE)$/i;
      let topicTxt = "";
      for (const cand of [x.ln, x.ty]) {
        const c = String(cand || "").trim();
        if (c && !GENERIC_TY.test(c) && !/^\d+$/.test(c) && c !== x.t) { topicTxt = c; break; }
      }
      const topic = topicTxt ? `<div class="slot-topic">📖 ${esc(toNewUz(topicTxt))}</div>` : "";
      html += `
        <div class="slot-row busy ${esc(k.cls)}" style="margin-bottom:6px;">
          <div class="slot-time">${t.pairLabel(x.s)}<span>${slot.start_time}${esc(slot.end_time ? "–" + slot.end_time : "")}</span></div>
          <div class="slot-info">
            <div class="slot-subj">${esc(k.isExam ? "📝" : (k.icon || "📘"))} ${esc(toNewUz(x.t || "—"))}</div>
            ${kindBadges({ study_type: x.st, lesson_format: x.lf })}
            <div class="slot-meta">🚪 <b>${esc(x.r || "—")}</b>${esc(x.i ? " · " + toNewUz(x.i) : "")}</div>
            ${groups ? `<div class="slot-meta">👥 ${esc(groups)}</div>` : ""}
            ${topic}
          </div>
        </div>`;
    }
  }
  box.innerHTML = html;
}
