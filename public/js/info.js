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
          ${o.photo ? `<img src="${o.photo}" alt="" style="width:100%;height:150px;object-fit:cover;border-radius:12px;margin-bottom:10px;" loading="lazy" />` : ""}
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span class="bento-tag">${(o.category || "GRANT").toUpperCase()}</span>
            <span style="font-size:11.5px;font-weight:800;color:${daysLeft !== null && daysLeft < 0 ? "#64748b" : "#34d399"};">${badge}</span>
          </div>
          <div style="font-size:14.5px;font-weight:800;color:var(--text);margin-bottom:6px;">${toNewUz(title)}</div>
          <div style="font-size:12px;color:var(--text-sec);line-height:1.45;margin-bottom:10px;">${toNewUz(body)}</div>
          ${
            o.apply_url
              ? `<a href="${o.apply_url}" target="_blank" class="hero-cta" style="text-decoration:none;padding:10px;font-size:12.5px;">${t.oppsApply || "🚀 Ariza topshirish / Batafsil →"}</a>`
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
              ? `<img src="${p.photo}" alt="" style="width:64px;height:64px;border-radius:16px;object-fit:cover;border:1px solid rgba(56,189,248,0.4);flex-shrink:0;" />`
              : `<div class="sq-ic c-blue" style="width:60px;height:60px;font-size:24px;flex-shrink:0;">👔</div>`
          }
          <div style="min-width:0;flex:1;">
            <div style="font-size:14px;font-weight:800;color:var(--text);">${toNewUz(nm)}</div>
            <div style="font-size:11.5px;color:#38bdf8;font-weight:600;margin-top:2px;">${toNewUz(tl)}</div>
            ${rc ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px;">${t.docsReception || "🕒 Qabul:"} ${toNewUz(rc)}</div>` : ""}
            <div style="display:flex;gap:10px;margin-top:5px;font-size:11px;">
              ${p.phone ? `<a href="tel:${p.phone}" style="color:#34d399;text-decoration:none;font-weight:700;">📞 ${p.phone}</a>` : ""}
              ${p.email ? `<a href="mailto:${p.email}" style="color:var(--text-sec);text-decoration:none;">✉️ ${p.email}</a>` : ""}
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
              ? `<img src="${d.cover}" alt="" style="width:52px;height:70px;object-fit:cover;border-radius:8px;flex-shrink:0;" />`
              : `<div class="sq-ic c-purple">📄</div>`
          }
          <div style="min-width:0;flex:1;">
            <div style="font-size:13.5px;font-weight:800;color:var(--text);">${toNewUz(tl)}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:3px;">${pagesTxt} · PDF ${d.pdf_mb || ""} MB</div>
          </div>
          ${
            d.pdf
              ? `<a href="${d.pdf}" target="_blank" class="btn-sm" style="text-decoration:none;">📥 PDF</a>`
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

/* ─── LOST & FOUND + BOOK/ITEM EXCHANGE MODULE ─── */
let lfAllItems = [];
let lfCurFilter = "all";

async function loadLfTab() {
  try {
    const res = await fetch("/api/uwed?action=lostfound").then((r) => r.json());
    if (res && Array.isArray(res.items)) lfAllItems = res.items;
  } catch (_) {}
  renderLfItems();
}

function filterLfItems(kind) {
  haptic("light");
  lfCurFilter = kind;
  ["all", "lost", "found", "exchange"].forEach((k) => {
    const mapId = { all: "lfFltAll", lost: "lfFltLost", found: "lfFltFound", exchange: "lfFltEx" }[k];
    const el = document.getElementById(mapId);
    if (el) el.classList.toggle("active", k === kind);
  });
  renderLfItems();
}

function renderLfItems() {
  const t = T();
  const box = document.getElementById("lfListContainer");
  if (!box) return;
  const list = lfCurFilter === "all" ? lfAllItems : lfAllItems.filter((x) => x.kind === lfCurFilter);
  if (!list.length) {
    box.innerHTML = `<div class="empty-msg">${t.lfEmpty || "Bu bõlimda hozircha e’lonlar yõq."}</div>`;
    return;
  }
  box.innerHTML = list
    .map((it) => {
      const badge =
        it.kind === "found"
          ? `<span style="background:rgba(16,185,129,0.2);color:#34d399;padding:2px 8px;border-radius:99px;font-size:10.5px;font-weight:800;">${t.lfBadgeFound || "🎉 TOPILDI"}</span>`
          : it.kind === "exchange"
          ? `<span style="background:rgba(56,189,248,0.2);color:#38bdf8;padding:2px 8px;border-radius:99px;font-size:10.5px;font-weight:800;">${t.lfBadgeEx || "📚 ALMASHINUV / TEKIN"}</span>`
          : `<span style="background:rgba(244,63,94,0.2);color:#fb7185;padding:2px 8px;border-radius:99px;font-size:10.5px;font-weight:800;">${t.lfBadgeLost || "🔍 YO'QOTILDI"}</span>`;
      const contactTxt = t.lfContactBtn ? t.lfContactBtn(it.contact.replace(/^@/, "")) : `💬 Bog'lanish (@${it.contact.replace(/^@/, "")})`;
      return `
        <div class="panel" style="margin-bottom:9px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            ${badge}
            <span style="font-size:11px;color:var(--text-muted);">${it.created_at || ""}</span>
          </div>
          <div style="font-size:14px;font-weight:800;color:var(--text);margin-bottom:4px;">${toNewUz(it.title)}</div>
          <div style="font-size:12px;color:var(--text-sec);line-height:1.45;margin-bottom:8px;">${toNewUz(it.desc)}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--text-muted);">
            <span>📍 ${toNewUz(it.place || "JIDU")}</span>
            ${
              it.contact
                ? `<a href="https://t.me/${it.contact.replace(/^@/, "")}" target="_blank" class="btn-sm" style="text-decoration:none;padding:4px 10px;">${contactTxt}</a>`
                : ""
            }
          </div>
        </div>`;
    })
    .join("");
}

function toggleLfPostForm() {
  haptic("light");
  const p = document.getElementById("lfPostFormPanel");
  p.style.display = p.style.display === "none" ? "block" : "none";
}

async function submitLfPost() {
  haptic("medium");
  const kind = document.getElementById("lfKindInput").value;
  const title = (document.getElementById("lfTitleInput").value || "").trim();
  const place = (document.getElementById("lfPlaceInput").value || "").trim();
  const contact = (document.getElementById("lfContactInput").value || "").trim();
  const desc = (document.getElementById("lfDescInput").value || "").trim();
  if (title.length < 3) return;
  const u = getCurrentUser();
  try {
    const res = await fetch("/api/uwed?action=lostfound", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        title,
        place,
        contact: contact || u.username || "uwedhelpdesk_bot",
        desc,
        author: u.first_name || "Talaba",
      }),
    }).then((r) => r.json());
    if (res && Array.isArray(res.items)) lfAllItems = res.items;
    document.getElementById("lfTitleInput").value = "";
    document.getElementById("lfDescInput").value = "";
    document.getElementById("lfPostFormPanel").style.display = "none";
    renderLfItems();
    trackEvent("post_lostfound", `${kind}:${title}`);
  } catch (_) {}
}
