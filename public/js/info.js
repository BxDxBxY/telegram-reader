/* ─── GRANTS & OPPORTUNITIES MODULE ─── */
function renderOppsTab() {
  const t = T();
  const box = document.getElementById("oppsListContainer");
  if (!box) return;
  const list = (STATE.campusData && STATE.campusData.opportunities) || [];
  if (!list.length) {
    box.innerHTML = `<div class="empty-msg">${t.oppsEmpty || "Hozircha faol dasturlar yo'q."}</div>`;
    return;
  }
  box.innerHTML = list
    .map((o) => {
      let title = o.title_uz || "";
      let body = o.body_uz || "";
      if (STATE.lang === "ru") {
        title = o.title_ru || o.title_uz || "";
        body = o.body_ru || o.body_uz || "";
      } else if (STATE.lang === "en") {
        title = o.title_en || o.title_uz || o.title_ru || "";
        body = o.body_en || o.body_uz || o.body_ru || "";
      }
      body = body.replace(/[#*_`]/g, "").slice(0, 260) + "...";
      const dl = o.deadline ? new Date(o.deadline) : null;
      const daysLeft = dl ? Math.ceil((dl.getTime() - Date.now()) / 86400000) : null;
      const badge =
        daysLeft === null
          ? "OPEN"
          : daysLeft < 0
          ? (t.oppsClosed || "Yopilgan")
          : (t.oppsDaysLeft ? t.oppsDaysLeft(daysLeft) : `⏳ ${daysLeft} kun qoldi`);
      return `
        <div class="panel" style="margin-bottom:10px;">
          ${o.photo ? `<img src="${safeHref(o.photo)}" alt="" style="width:100%;height:150px;object-fit:cover;border-radius:12px;margin-bottom:10px;" loading="lazy" />` : ""}
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span class="bento-tag">${esc((o.category || "GRANT").toUpperCase())}</span>
            <span style="font-size:11.5px;font-weight:800;color:${daysLeft !== null && daysLeft < 0 ? "#64748b" : "#34d399"};">${badge}</span>
          </div>
          <div style="font-size:14.5px;font-weight:800;color:var(--text);margin-bottom:6px;">${esc(toNewUz(title))}</div>
          <div style="font-size:12px;color:var(--text-sec);line-height:1.45;margin-bottom:10px;">${esc(toNewUz(body))}</div>
          ${
            o.apply_url
              ? `<a href="${safeHref(o.apply_url)}" target="_blank" class="hero-cta" style="text-decoration:none;padding:10px;font-size:12.5px;">${t.oppsApply || "🚀 Ariza topshirish / Batafsil →"}</a>`
              : ""
          }
        </div>`;
    })
    .join("");
}

/* ─── LEADERSHIP (RECTORATE) & UNIVERSITY DOCUMENTS MODULE ─── */
function renderDocsTab() {
  const t = T();
  const leadBox = document.getElementById("leadershipContainer");
  const docsBox = document.getElementById("documentsContainer");
  if (!leadBox || !docsBox) return;
  const leaders = (STATE.campusData && STATE.campusData.leadership) || [];
  leadBox.innerHTML = leaders
    .map((p) => {
      let nm = (p.name && (p.name[STATE.lang] || p.name.uz || p.name.ru)) || "";
      let tl = (p.title && (p.title[STATE.lang] || p.title.uz || p.title.ru)) || "";
      let rc = (p.reception && (p.reception[STATE.lang] || p.reception.uz || p.reception.ru)) || "";
      return `
        <div class="panel" style="margin-bottom:10px;display:flex;gap:12px;align-items:center;">
          ${
            p.photo
              ? `<img src="${safeHref(p.photo)}" alt="" style="width:64px;height:64px;border-radius:16px;object-fit:cover;border:1px solid rgba(56,189,248,0.4);flex-shrink:0;" />`
              : `<div class="sq-ic c-blue" style="width:60px;height:60px;font-size:24px;flex-shrink:0;">👔</div>`
          }
          <div style="min-width:0;flex:1;">
            <div style="font-size:14px;font-weight:800;color:var(--text);">${esc(toNewUz(nm))}</div>
            <div style="font-size:11.5px;color:#38bdf8;font-weight:600;margin-top:2px;">${esc(toNewUz(tl))}</div>
            ${rc ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px;">${t.docsReception || "🕒 Qabul:"} ${esc(toNewUz(rc))}</div>` : ""}
            <div style="display:flex;gap:10px;margin-top:5px;font-size:11px;">
              ${p.phone ? `<a href="tel:${esc(p.phone)}" style="color:#34d399;text-decoration:none;font-weight:700;">📞 ${esc(p.phone)}</a>` : ""}
              ${p.email ? `<a href="mailto:${esc(p.email)}" style="color:var(--text-sec);text-decoration:none;">✉️ ${esc(p.email)}</a>` : ""}
            </div>
          </div>
        </div>`;
    })
    .join("");

  const docs = (STATE.campusData && STATE.campusData.documents) || [];
  docsBox.innerHTML = docs
    .map((d) => {
      let tl = (d.title && (d.title[STATE.lang] || d.title.uz || d.title.ru)) || "";
      const pagesTxt = t.docsPages ? t.docsPages(d.pages) : `📑 ${d.pages || ""} sahifa`;
      return `
        <div class="panel" style="margin-bottom:10px;display:flex;gap:12px;align-items:center;">
          ${
            d.cover
              ? `<img src="${safeHref(d.cover)}" alt="" style="width:52px;height:70px;object-fit:cover;border-radius:8px;flex-shrink:0;" />`
              : `<div class="sq-ic c-purple">📄</div>`
          }
          <div style="min-width:0;flex:1;">
            <div style="font-size:13.5px;font-weight:800;color:var(--text);">${esc(toNewUz(tl))}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:3px;">${esc(pagesTxt)} · PDF ${esc(d.pdf_mb || "")} MB</div>
          </div>
          ${
            d.pdf
              ? `<a href="${safeHref(d.pdf)}" target="_blank" class="btn-sm" style="text-decoration:none;">📥 PDF</a>`
              : ""
          }
        </div>`;
    })
    .join("");
}

function switchDocsSubTab(which) {
  haptic("light");
  document.getElementById("docsSubLead").classList.toggle("active", which === "lead");
  document.getElementById("docsSubRules").classList.toggle("active", which === "rules");
  document.getElementById("leadershipContainer").style.display = which === "lead" ? "block" : "none";
  document.getElementById("documentsContainer").style.display = which === "rules" ? "block" : "none";
}
