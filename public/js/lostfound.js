/* ─── LOST & FOUND + BOOK/ITEM EXCHANGE ─── */
let lfAllItems = null; // null = not loaded yet
let lfCurFilter = "all";
const LF_FILTERS = { all: "lfFltAll", lost: "lfFltLost", found: "lfFltFound", exchange: "lfFltEx" };

async function loadLfTab() {
  renderLfItems();
  try {
    const res = await api("/api/uwed?action=lostfound");
    if (Array.isArray(res.items)) lfAllItems = res.items;
    renderLfItems();
  } catch (e) {
    if (lfAllItems) return showToast(`⚠️ ${apiErrorText(e)}`);
    document.getElementById("lfListContainer").innerHTML = `<div class="empty-msg">⚠️ ${apiErrorText(e)}</div>`;
  }
}

function filterLfItems(kind) {
  haptic("light");
  lfCurFilter = kind;
  for (const [k, id] of Object.entries(LF_FILTERS)) document.getElementById(id).classList.toggle("active", k === kind);
  renderLfItems();
}

function lfItemHtml(it) {
  const t = T();
  const [bg, color, label] = {
    found: ["rgba(16,185,129,0.2)", "#34d399", t.lfBadgeFound],
    exchange: ["rgba(56,189,248,0.2)", "#38bdf8", t.lfBadgeEx],
  }[it.kind] || ["rgba(244,63,94,0.2)", "#fb7185", t.lfBadgeLost];
  const contact = String(it.contact || "").replace(/^@/, "");
  // A contact is either a Telegram username or a phone number.
  const isPhone = /^\+?[\d() -]{7,}$/.test(contact);
  const href = isPhone ? `tel:${contact.replace(/[^\d+]/g, "")}` : `https://t.me/${encodeURIComponent(contact)}`;
  let action = "";
  if (it.mine || STATE.isAdmin) action = `<button class="btn-sm" onclick="resolveLfPost(${jsArg(it.id)})">${t.lfResolveBtn}</button>`;
  else if (contact) action = `<a href="${safeHref(href)}" target="_blank" rel="noopener" class="btn-sm" style="text-decoration:none;padding:4px 10px;">${esc(isPhone ? `📞 ${contact}` : t.lfContactBtn(contact))}</a>`;
  return `
    <div class="panel" style="margin-bottom:9px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <span style="background:${bg};color:${color};padding:2px 8px;border-radius:99px;font-size:10.5px;font-weight:800;">${label}</span>
        <span style="font-size:11px;color:var(--text-muted);">${esc(it.created_at)}</span>
      </div>
      <div style="font-size:14px;font-weight:800;color:var(--text);margin-bottom:4px;">${esc(toNewUz(it.title))}</div>
      <div style="font-size:12px;color:var(--text-sec);line-height:1.45;margin-bottom:8px;">${esc(toNewUz(it.desc))}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11.5px;color:var(--text-muted);">
        <span>📍 ${esc(toNewUz(it.place || "UWED"))}</span>
        ${action}
      </div>
    </div>`;
}

function renderLfItems() {
  const box = document.getElementById("lfListContainer");
  if (!box) return;
  if (lfAllItems === null) {
    box.innerHTML = `<div class="empty-msg">⏳ ${T().loading}</div>`;
    return;
  }
  const list = lfCurFilter === "all" ? lfAllItems : lfAllItems.filter((x) => x.kind === lfCurFilter);
  box.innerHTML = list.length ? list.map(lfItemHtml).join("") : `<div class="empty-msg">${T().lfEmpty}</div>`;
}

function toggleLfPostForm() {
  haptic("light");
  const p = document.getElementById("lfPostFormPanel");
  p.style.display = p.style.display === "none" ? "block" : "none";
}

async function sendLf(body) {
  const res = await api("/api/uwed?action=lostfound", { body });
  if (Array.isArray(res.items)) lfAllItems = res.items;
  renderLfItems();
  if (res.ok) return true;
  showToast(`⚠️ ${T().lfErrors[res.error] || T().errServer}`);
  return false;
}

async function submitLfPost() {
  const val = (id) => document.getElementById(id).value.trim();
  const title = val("lfTitleInput");
  if (title.length < 3) return document.getElementById("lfTitleInput").focus();
  haptic("medium");
  const btn = document.getElementById("lfNewPostSubmit");
  const u = getCurrentUser();
  btn.disabled = true;
  try {
    const ok = await sendLf({
      kind: val("lfKindInput"), title, place: val("lfPlaceInput"), desc: val("lfDescInput"),
      contact: val("lfContactInput") || u.username || "", author: u.first_name || "",
    });
    if (!ok) return;
    for (const id of ["lfTitleInput", "lfPlaceInput", "lfDescInput"]) document.getElementById(id).value = "";
    document.getElementById("lfPostFormPanel").style.display = "none";
    showToast(T().lfPosted);
  } catch (e) {
    showToast(`⚠️ ${apiErrorText(e)}`);
  } finally {
    btn.disabled = false;
  }
}

async function resolveLfPost(id) {
  if (!confirm(T().lfResolveConfirm)) return;
  haptic("medium");
  try {
    if (await sendLf({ resolve: id })) showToast(T().lfResolved);
  } catch (e) {
    showToast(`⚠️ ${apiErrorText(e)}`);
  }
}
