/* Teachers Tab & Radar */
let teacherSearchTimer = null;
function onTeacherSearchInput() {
  clearTimeout(teacherSearchTimer);
  const q = (document.getElementById("teacherSearchInput").value || "").trim();
  renderTeachersList(q);
  if (q.length >= 2) {
    teacherSearchTimer = setTimeout(() => {
      trackEvent("search_query", `teacher:${q}`);
      fetchTeachersLive(q);
    }, 320);
  }
}

async function fetchTeachersLive(q) {
  try {
    const data = await api(`/api/uwed?action=search_teachers&q=${encodeURIComponent(q)}&lang=${encodeURIComponent(STATE.lang)}`);
    if (Array.isArray(data.data) && data.data.length) {
      const existingIds = new Set(STATE.teachers.map((t) => t.id));
      for (const t of data.data) {
        if (!existingIds.has(t.id)) {
          STATE.teachers.push({ id: t.id, full_name: t.full_name });
        }
      }
      renderTeachersList(q);
    }
  } catch (e) {
    console.warn("teacher search failed:", e); // the list on the device is already shown
  }
}

function findTeacherCurrentLocation(tid) {
  const cur = detectCurrentSlotAndDay();
  for (const r of STATE.rooms) {
    const evs = STATE.eventsByRoom[r.id] || [];
    for (const ev of evs) {
      if (ev.tid === tid && Number(ev.d) === Number(cur.day) && Number(ev.s) === Number(cur.slot)) {
        return { room: r.name, title: ev.t, slot: cur.slot };
      }
    }
  }
  return null;
}

function renderTeachersList(query = "") {
  const t = T();
  const q = (query || "").trim();
  const filtered = STATE.teachers
    .filter((item) => !q || smartPersonMatch(item.full_name || "", q))
    .slice(0, 45);

  const container = document.getElementById("teachersList");
  if (!filtered.length) {
    container.innerHTML = `<div class="empty-msg">${t.teacherEmpty}</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((item) => {
      const loc = findTeacherCurrentLocation(item.id);
      const subHtml = loc
        ? `<div class="list-sub now-active">${esc(t.teacherNow(loc.slot, loc.room, loc.title))}</div>`
        : `<div class="list-sub">${t.teacherTap}</div>`;
      const dispName = toNewUz(item.full_name || "");
      const safeName = dispName;
      return `
        <div class="list-item" onclick="openPersonModal('TEACHER', ${jsArg(item.id)}, ${jsArg(safeName)})">
          <div class="list-main">
            <div class="list-title">👨‍🏫 ${esc(dispName)}</div>
            ${subHtml}
          </div>
          <span style="color:var(--text-muted); font-size:18px;">›</span>
        </div>
      `;
    })
    .join("");
}

/* Students Tab */
let studentSearchTimer = null;
function renderStudentsDefault() {
  const histHtml = renderSearchHistoryHtml("STUDENT");
  document.getElementById("studentsList").innerHTML =
    histHtml + `<div class="empty-msg">${T().studentDefault}</div>`;
}

function clearStudentSearch() {
  const inp = document.getElementById("studentSearchInput");
  const clr = document.getElementById("studentSearchClearBtn");
  if (inp) { inp.value = ""; inp.focus(); }
  if (clr) clr.style.display = "none";
  renderStudentsDefault();
}

function onStudentSearchInput() {
  clearTimeout(studentSearchTimer);
  const rawVal = (document.getElementById("studentSearchInput").value || "");
  const clr = document.getElementById("studentSearchClearBtn");
  if (clr) clr.style.display = rawVal.length ? "block" : "none";
  const q = rawVal.trim();
  if (q.length < 2) {
    renderStudentsDefault();
    return;
  }
  document.getElementById("studentsList").innerHTML = `<div class="empty-msg">${T().searching}</div>`;
  studentSearchTimer = setTimeout(() => {
    trackEvent("search_query", `student:${q}`);
    searchStudentsAndStreams(q);
  }, 320);
}

async function searchStudentsAndStreams(q) {
  const t = T();
  const container = document.getElementById("studentsList");
  let html = "";
  let failed = "";

  try {
    const data = await api(`/api/uwed?action=search_students&q=${encodeURIComponent(q)}&lang=${encodeURIComponent(STATE.lang)}`);
    const students = Array.isArray(data.data) ? data.data : [];
    for (const s of students.slice(0, 25)) {
      const resolved = resolveStudentDisplayName(s);
      const safeName = resolved.name;
      const subTxt = resolved.sub || t.studentSub;
      html += `
        <div class="list-item" onclick="openPersonModal('STUDENT', ${jsArg(s.id)}, ${jsArg(`${t.studentItem}: ${safeName}`)})">
          <div class="list-main">
            <div class="list-title">🎓 ${esc(resolved.name)}</div>
            <div class="list-sub">${esc(subTxt)}</div>
          </div>
          <span style="color:var(--text-muted); font-size:18px;">›</span>
        </div>
      `;
    }
  } catch (e) {
    failed = apiErrorText(e);
  }

  const qUp = q.toUpperCase();
  const matchedStreams = new Map();
  for (const r of STATE.rooms) {
    for (const ev of STATE.eventsByRoom[r.id] || []) {
      if (ev.g) {
        const parts = String(ev.g).match(/[A-Za-z0-9\-]+/g) || [];
        for (const part of parts) {
          const pClean = part.trim();
          if (pClean.length >= 2 && pClean.toUpperCase().includes(qUp)) {
            const grpKey = `grp:${pClean}`;
            if (!matchedStreams.has(grpKey) && matchedStreams.size < 15) {
              matchedStreams.set(grpKey, {
                code: pClean,
                title: inLang(`Группа ${pClean}`, `Guruh ${pClean}`, `Group ${pClean}`),
                spec: ev.t || "Dars jadvali",
                instr: ev.i || "",
                is_group: true,
              });
            }
          }
        }
      }
      if (
        (ev.c && ev.c.toUpperCase().includes(qUp)) ||
        (ev.t && ev.t.toUpperCase().includes(qUp)) ||
        (ev.sp && ev.sp.toUpperCase().includes(qUp))
      ) {
        const key = ev.c || ev.t;
        if (key && !matchedStreams.has(key) && matchedStreams.size < 15) {
          matchedStreams.set(key, { code: key, title: ev.t, spec: ev.sp || ev.g, instr: ev.i });
        }
      }
    }
  }

  for (const st of matchedStreams.values()) {
    const code = String(st.code || "");
    const clickCall = st.is_group
      ? `openPersonModal('STUDENT', ${jsArg(`grp:${code}`)}, ${jsArg(`Guruh: ${code}`)})`
      : `openStreamModal(${jsArg(code)})`;
    const icon = st.is_group ? "👥" : "📚";
    const label = st.is_group ? `${inLang("Группа", "Guruh", "Group")}: <b>${esc(st.code)}</b>` : esc(`${t.streamItem}: ${st.code} — ${toNewUz(st.title)}`);
    html += `
      <div class="list-item" onclick="${clickCall}">
        <div class="list-main">
          <div class="list-title">${icon} ${label}</div>
          <div class="list-sub">${esc([toNewUz(st.spec), toNewUz(st.instr)].filter(Boolean).join(" · "))}</div>
        </div>
        <span style="color:var(--text-muted); font-size:18px;">›</span>
      </div>
    `;
  }

  if (failed) html += `<div class="empty-msg">⚠️ ${esc(failed)}</div>`;
  container.innerHTML = html || `<div class="empty-msg">${inLang("Никого не нашли", "Heç kim topilmadi", "Nobody found")}</div>`;
}
