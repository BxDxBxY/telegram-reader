"use strict";
const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
if (tg) { tg.ready(); tg.expand(); }

const $ = (id) => document.getElementById(id);
const ESC_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC_MAP[c]);
const jsArg = (v) => esc(JSON.stringify(String(v ?? "")));

// The key arrives in the link; keep it out of the address, history and screenshots.
const ADMIN_KEY = (() => {
  const url = new URL(location.href);
  const key = url.searchParams.get("key");
  if (key) {
    sessionStorage.setItem("uwed_admin_key", key);
    url.searchParams.delete("key");
    history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
  return key || sessionStorage.getItem("uwed_admin_key") || "";
})();

let DATA = { users: [] };
let selectedUid = null;
let maintenance = false;
let userFilter = "all";
let ticketFilter = "open";
const drafts = {}; // unsent replies survive a refresh

function notice(text) {
  const el = $("notice");
  el.textContent = text;
  el.style.display = "block";
  clearTimeout(notice.timer);
  notice.timer = setTimeout(() => (el.style.display = "none"), 5000);
}

async function call(query, body) {
  const headers = { "Content-Type": "application/json" };
  if (ADMIN_KEY) headers["X-Admin-Key"] = ADMIN_KEY;
  if (tg && tg.initData) headers["X-Tg-Init-Data"] = tg.initData;
  const res = await fetch(`/api/telemetry${query}`, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

/** Run an admin action; shows the error and returns null when it fails. */
async function act(body, query = "") {
  try {
    const res = await call(query, body);
    if (res.success === false) throw new Error(res.error || "не выполнено");
    return res;
  } catch (e) {
    notice(`⚠️ Не получилось: ${e.message}`);
    return null;
  }
}

async function loadData() {
  try {
    DATA = await call("");
  } catch (e) {
    // Strangers see an empty page; the owner sees why it does not open.
    if (e.status === 404 && !ADMIN_KEY && !(tg && tg.initData)) document.body.innerHTML = "";
    else notice(e.status === 404 ? "Нет доступа. Откройте панель командой /admin в боте." : `⚠️ Сервер не ответил: ${e.message}`);
    return;
  }
  $("adminRoot").style.display = "block";
  renderAll();
}

function renderAll() {
  const s = DATA.summary || {};
  maintenance = Boolean(s.maintenance_mode);
  $("kpiUsers").textContent = s.total_users;
  $("kpiMoodle").textContent = s.moodle_connected;
  $("kpiBlocked").textContent = s.blocked_users;
  $("kpiSubs").textContent = s.total_subscriptions;
  $("kpiEvents").textContent = s.total_events;
  $("kpiFeedbacks").textContent = (DATA.ticket_stats || {}).open || 0;
  renderMaintenance();
  renderHealth();
  renderTickets();
  renderUsersTable();
  renderChannels();
  $("topRooms").innerHTML = pills(DATA.counters && DATA.counters.rooms);
  $("topSearches").innerHTML = pills(DATA.counters && DATA.counters.searches);
  $("eventsTable").innerHTML = (DATA.events || []).map((e) => `
    <tr>
      <td>${esc(e.ts)}</td>
      <td><a href="javascript:void(0)" style="color:#38bdf8;text-decoration:none;font-weight:700;" onclick="openUserModal(${jsArg(e.uid)})">${esc(e.name)}</a> ${esc(e.username)}</td>
      <td><span class="pill">${esc(e.source)}</span></td>
      <td><b>${esc(e.action)}</b></td>
      <td>${esc(e.detail)}</td>
    </tr>`).join("") || "<tr><td colspan='5' style='color:var(--muted);'>Пока пусто</td></tr>";
}

function pills(obj) {
  const entries = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).slice(0, 20);
  if (!entries.length) return "<span style='color:var(--muted);font-size:13px;'>Пока пусто</span>";
  return entries.map(([k, v]) => `<span class="pill">${esc(k)}: <b>${Number(v)}</b></span>`).join(" ");
}

// ── Service health ──
const JOB_NAMES = { alerts: "Уведомления", snapshot: "Расписание", channels: "Каналы" };
const JOB_MAX_AGE_MIN = { alerts: 30, snapshot: 24 * 60, channels: 24 * 60 };

function ago(ms) {
  if (!ms) return "ещё не было";
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  return min < 48 * 60 ? `${Math.round(min / 60)} ч назад` : `${Math.round(min / 1440)} дн назад`;
}

function renderHealth() {
  const lines = [];
  if (DATA.db_loaded === false) lines.push("🔴 <b>База данных недоступна</b> — изменения не сохраняются");
  for (const [name, title] of Object.entries(JOB_NAMES)) {
    const j = (DATA.jobs || {})[name] || {};
    const late = !j.last_success || Date.now() - j.last_success > JOB_MAX_AGE_MIN[name] * 60000;
    const error = (j.last_result && j.last_result.error) || "";
    lines.push(`${late ? "🟡" : "🟢"} ${title}: <b>${ago(j.last_success)}</b>${error ? ` · ошибка: ${esc(error)}` : ""}`);
  }
  const m = DATA.campus_snapshot_meta;
  if (m) lines.push(`📸 ${Number(m.rooms_count) || 0} кабинетов, ${Number(m.teachers_count) || 0} преподавателей, ${Number(m.events_count) || 0} занятий · неделя с ${esc(m.week_monday || "?")}`);
  if (DATA.campus_relay_url) lines.push(`🖥 Релей кампуса: <code>${esc(DATA.campus_relay_url)}</code>`);
  $("sysHealthMeta").innerHTML = lines.join("<br>");
}

async function busy(btn, fn) {
  const text = btn.textContent;
  btn.disabled = true;
  btn.textContent = "⏳…";
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.textContent = text;
  }
}

function triggerAlertsNow() {
  return busy($("btnRunAlerts"), async () => {
    const r = await act({}, "?action=cron_alerts&force=1");
    if (!r) return;
    notice(`✅ Отправлено: ${r.alerts_dispatched}. Проверено подписок: ${r.checked_subs}, Moodle: ${r.refreshed_moodle} из ${r.checked_moodle}.`);
    await loadData();
  });
}

function runSnapshotSync() {
  return busy($("btnRunSync"), async () => {
    const r = await act({ action: "request_sync" });
    if (!r) return;
    const x = r.result || {};
    notice(x.error ? `⚠️ Расписание не обновлено: ${x.error}. Прежние данные сохранены.` : `✅ Расписание обновлено: ${x.events ?? "?"} занятий.`);
    await loadData();
  });
}

function renderMaintenance() {
  const badge = $("maintStatusBadge");
  const btn = $("maintToggleBtn");
  const [bg, fg] = maintenance ? ["rgba(244,63,94,0.18)", "#fb7185"] : ["rgba(16,185,129,0.18)", "#34d399"];
  Object.assign(badge.style, { background: bg, color: fg, borderColor: fg });
  badge.textContent = maintenance ? "🔴 Включены: доступ только у администраторов" : "🟢 Бот открыт для всех";
  btn.style.background = maintenance ? "linear-gradient(135deg, #10b981, #06b6d4)" : "linear-gradient(135deg, #f43f5e, #fb7185)";
  btn.textContent = maintenance ? "Открыть для всех" : "Включить тех. работы";
}

async function toggleMaintenanceMode() {
  if (!maintenance && !confirm("Закрыть бота и Mini App для всех, кроме администраторов?")) return;
  const r = await act({ action: "admin_toggle_maintenance", enabled: !maintenance });
  if (!r) return;
  maintenance = Boolean(r.maintenance_mode);
  renderMaintenance();
}

// ── Tickets ──
const TICKET_STATUS = { new: ["Новое", "#38bdf8"], in_progress: ["В работе", "#f59e0b"], answered: ["Есть ответ", "#34d399"], closed: ["Закрыто", "#94a3b8"] };
const TICKET_CATEGORY = { suggestion: "💡 Идея", bug: "🐞 Ошибка", question: "❓ Вопрос", schedule: "📅 Расписание", other: "💬 Другое" };
const TICKET_FILTERS = { open: "Открытые", answered: "С ответом", closed: "Закрытые", all: "Все" };
const matchesFilter = (t) => ticketFilter === "all" || (ticketFilter === "open" ? ["new", "in_progress"].includes(t.status) : t.status === ticketFilter);

function setTicketFilter(f) {
  ticketFilter = f;
  renderTickets();
}

function duration(min) {
  if (min == null) return "—";
  return min < 60 ? `${min} мин` : min < 48 * 60 ? `${Math.round(min / 60)} ч` : `${Math.round(min / 1440)} дн`;
}

function ticketHtml(t) {
  const [label, color] = TICKET_STATUS[t.status] || TICKET_STATUS.new;
  const messages = (t.messages || []).map((m) => `<div class="ticket-msg ${m.from === "admin" ? "admin" : ""}"><small>${m.from === "admin" ? "Вы" : "Пользователь"} · ${esc(m.ts)}</small>\n${esc(m.text)}</div>`).join("");
  const canReply = /^\d+$/.test(String(t.uid));
  const statusBtns = Object.entries(TICKET_STATUS).filter(([k]) => k !== t.status && k !== "new" && k !== "answered")
    .map(([k, [name]]) => `<button class="btn-sm" onclick="setTicketStatus(${jsArg(t.id)}, '${k}')">${name}</button>`).join("");
  return `
    <div class="ticket">
      <div class="ticket-head">
        <b style="color:${color};">${label}</b>
        <span>#${esc(t.no)}</span>
        <span>${TICKET_CATEGORY[t.category] || esc(t.category)}</span>
        ${t.rating ? `<span style="color:#fbbf24;">${"★".repeat(Math.min(5, Number(t.rating)))}</span>` : ""}
        <span>${esc(t.ts)}</span>
        <a href="javascript:void(0)" style="color:#38bdf8;" onclick="openUserModal(${jsArg(t.uid)})">${esc(t.name)}</a>
        <span>${esc(t.phone || (t.username ? `@${String(t.username).replace(/^@/, "")}` : ""))}</span>
      </div>
      <div class="ticket-text">${esc(t.message)}</div>
      ${messages}
      <div class="ticket-actions">
        ${canReply
          ? `<input type="text" class="input" id="reply_${esc(t.id)}" value="${esc(drafts[t.id] || "")}" placeholder="Ответ придёт в чат с ботом" oninput="drafts[${jsArg(t.id)}] = this.value" onkeydown="if(event.key==='Enter') replyToTicket(${jsArg(t.id)})" />
             <button class="btn" onclick="replyToTicket(${jsArg(t.id)})">Ответить</button>`
          : `<span style="font-size:12px;color:var(--muted);">Отправлено из браузера: ответ в Telegram невозможен.</span>`}
        ${statusBtns}
      </div>
    </div>`;
}

function renderTickets() {
  const s = DATA.ticket_stats || {};
  const cats = Object.entries(s.by_category || {}).map(([k, n]) => `${TICKET_CATEGORY[k] || esc(k)}: <b>${Number(n)}</b>`).join(" · ");
  $("ticketStats").innerHTML = [
    `Открыто: <b>${Number(s.open) || 0}</b>`,
    `ждут больше двух дней: <b>${Number(s.overdue) || 0}</b>`,
    `за 7 дней: <b>${Number(s.last_7_days) || 0}</b>`,
    `средняя оценка: <b>${esc(s.avg_rating ?? "—")}</b>`,
    `обычно отвечаем за <b>${duration(s.median_reply_mins)}</b>`,
  ].join(" · ") + (cats ? `<br>${cats}` : "");
  $("ticketFilters").innerHTML = Object.entries(TICKET_FILTERS)
    .map(([k, name]) => `<button class="btn-sm ${k === ticketFilter ? "active" : ""}" onclick="setTicketFilter('${k}')">${name}</button>`).join("");
  const list = (DATA.feedbacks || []).filter(matchesFilter);
  $("ticketList").innerHTML = list.slice(0, 60).map(ticketHtml).join("") || "<div style='color:var(--muted);font-size:13px;'>Здесь пусто</div>";
}

function putTicket(t) {
  DATA.feedbacks = DATA.feedbacks.map((x) => (x.id === t.id ? { ...x, ...t } : x));
}

async function replyToTicket(id) {
  const text = (drafts[id] || "").trim();
  if (!text) return $(`reply_${id}`).focus();
  const r = await act({ action: "admin_ticket_reply", ticket_id: id, text });
  if (!r) return;
  delete drafts[id];
  notice(r.delivered ? "✅ Ответ доставлен" : "⚠️ Ответ сохранён, но бот не смог написать пользователю. Он увидит ответ в Mini App.");
  if (r.ticket) putTicket({ ...r.ticket, status: r.ticket.status || "answered" });
  loadData();
}

async function setTicketStatus(id, status) {
  const r = await act({ action: "admin_ticket_status", ticket_id: id, status });
  if (r) loadData();
}

// ── Users ──
function setUserFilter(f) {
  userFilter = f;
  renderUsersTable();
}

const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ") || "Гость";

function renderUsersTable() {
  const q = $("userSearchInput").value.trim().toLowerCase();
  const moodle = DATA.moodle_users || {};
  const subs = DATA.subscriptions || {};
  const has = { all: () => true, moodle: (u) => moodle[u.id] && moodle[u.id].connected, subs: (u) => subs[u.id], blocked: (u) => u.blocked };
  for (const [k, id] of Object.entries({ all: "ufAll", moodle: "ufMoodle", subs: "ufSubs", blocked: "ufBlocked" })) $(id).classList.toggle("active", k === userFilter);
  const list = (DATA.users || []).filter((u) => has[userFilter](u) && (!q || `${u.id} ${fullName(u)} ${u.username || ""} ${u.phone || ""}`.toLowerCase().includes(q)));
  $("usersTable").innerHTML = list.slice(0, 300).map((u) => `
    <tr>
      <td>
        ${u.blocked ? `<span class="status-blk">🚫 Закрыт</span>` : `<span class="status-ok">✅ Открыт</span>`}
        <div style="margin-top:3px;">
          ${has.moodle(u) ? `<span class="pill">🎓 Moodle</span>` : ""}
          ${has.subs(u) ? `<span class="pill">📅</span>` : ""}
          ${u.bot_blocked ? `<span class="pill">🔕 бот отключён</span>` : ""}
        </div>
      </td>
      <td>
        <b>${esc(fullName(u))}</b>
        <div style="font-size:11px;color:var(--muted);"><code>${esc(u.id)}</code> · ${esc(u.preferred_lang || u.language_code || "")}</div>
        ${u.admin_note ? `<div style="font-size:11px;color:#fbbf24;margin-top:2px;">📝 ${esc(u.admin_note)}</div>` : ""}
      </td>
      <td>
        <div>${u.username ? `@${esc(u.username)}` : "—"}</div>
        <div style="font-size:11.5px;color:#34d399;font-weight:700;">${esc(u.phone)}</div>
      </td>
      <td><b>${Number(u.actions_count) || 0}</b></td>
      <td style="font-size:11.5px;">${esc(u.last_seen)}</td>
      <td style="color:var(--muted);font-size:11.5px;max-width:220px;">${esc((u.last_actions || []).slice(0, 3).map((a) => `${a.action}${a.detail ? ` (${a.detail})` : ""}`).join(", "))}</td>
      <td>
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <button class="btn-sm" onclick="openUserModal(${jsArg(u.id)})">Открыть</button>
          <button class="btn-sm ${u.blocked ? "btn-success" : "btn-danger"}" onclick="setBlocked(${jsArg(u.id)}, ${!u.blocked})">${u.blocked ? "✅ Открыть доступ" : "🚫 Закрыть"}</button>
        </div>
      </td>
    </tr>`).join("") + (list.length > 300 ? `<tr><td colspan="7" style="color:var(--muted);">Показаны 300 из ${list.length}. Уточните поиск.</td></tr>` : "")
    || "<tr><td colspan='7' style='color:var(--muted);'>Никого не нашли</td></tr>";
}

const findUser = (uid) => (DATA.users || []).find((x) => String(x.id) === String(uid));

async function setBlocked(uid, blocked) {
  if (blocked && !confirm("Закрыть этому пользователю доступ к боту и Mini App?")) return;
  if (!(await act({ action: "admin_toggle_block", target_uid: uid, blocked }))) return;
  await loadData();
  if (selectedUid === uid) openUserModal(uid);
}

function openUserModal(uid) {
  const u = findUser(uid);
  if (!u) return notice("Этого пользователя нет в базе.");
  selectedUid = String(uid);
  $("umName").textContent = fullName(u);
  $("umMeta").textContent = `ID ${u.id} · ${u.username ? `@${u.username}` : "без username"} · ${u.phone || "без телефона"} · с ${u.first_seen || "—"}`;
  $("umNoteInput").value = u.admin_note || "";
  $("umStatusBadge").innerHTML = u.blocked ? `<span class="status-blk">🚫 Доступ закрыт</span>` : `<span class="status-ok">✅ Доступ открыт</span>`;
  $("umToggleBlockBtn").textContent = u.blocked ? "✅ Открыть доступ" : "🚫 Закрыть доступ";
  $("umToggleBlockBtn").className = `btn ${u.blocked ? "btn-success" : "btn-danger"}`;
  $("umTopActions").innerHTML = pills(u.top_actions);
  $("umActionsList").innerHTML = (u.last_actions || []).map((a) => `
    <tr>
      <td style="font-size:11.5px; color:var(--muted);">${esc(a.ts)}</td>
      <td><b>${esc(a.action)}</b></td>
      <td><code>${esc(a.detail || "—")}</code></td>
    </tr>`).join("") || "<tr><td colspan='3' style='color:var(--muted);'>Пока пусто</td></tr>";
  $("userModal").classList.add("open");
}

function closeUserModal() {
  $("userModal").classList.remove("open");
  selectedUid = null;
}

function toggleCurrentModalUserBlock() {
  const u = selectedUid && findUser(selectedUid);
  if (u) return setBlocked(selectedUid, !u.blocked);
}

async function saveModalUserNote() {
  if (!selectedUid) return;
  const r = await act({ action: "admin_set_note", target_uid: selectedUid, note: $("umNoteInput").value });
  if (!r) return;
  notice("✅ Заметка сохранена");
  loadData();
}

async function sendDirectMsgToModalUser() {
  const input = $("umMsgInput");
  const text = input.value.trim();
  if (!selectedUid || !text) return;
  const r = await call("", { action: "admin_send_message", target_uid: selectedUid, text }).catch((e) => ({ error: e.message }));
  if (r.success) {
    input.value = "";
    notice("✅ Доставлено");
  } else notice(`⚠️ Не доставлено: ${(r.tg_response && r.tg_response.description) || r.error || "пользователь не запускал бота"}`);
}

async function sendBroadcast() {
  const input = $("broadcastInput");
  const text = input.value.trim();
  if (!text) return input.focus();
  const n = (DATA.users || []).filter((u) => /^\d+$/.test(String(u.id)) && !u.blocked && !u.bot_blocked).length;
  if (!confirm(`Отправить сообщение ${n} пользователям? Отменить рассылку нельзя.\n\n${text}`)) return;
  input.disabled = true;
  const r = await act({ action: "admin_send_message", target_uid: "ALL", text });
  input.disabled = false;
  if (!r) return;
  input.value = "";
  notice(`✅ Доставлено ${r.delivered} из ${r.total}${r.not_attempted ? `. Не успели отправить: ${r.not_attempted}` : ""}`);
  loadData();
}

// ── Channels ──
function renderChannels() {
  $("trackedChannelsList").innerHTML = (DATA.tracked_channels || []).map((ch) => `
    <span class="pill" style="display:inline-flex;align-items:center;gap:8px;padding:6px 11px;">
      <a href="https://t.me/${encodeURIComponent(ch)}" target="_blank" rel="noopener" style="color:#38bdf8;text-decoration:none;font-weight:800;">@${esc(ch)}</a>
      <button class="btn-sm btn-danger" style="padding:2px 6px;font-size:10px;" onclick="removeTrackedChannel(${jsArg(ch)})">✕</button>
    </span>`).join("") + `<span class="pill">📰 постов: ${(DATA.channel_posts || []).length}</span>`;
}

async function channelAction(body, done) {
  const r = await act(body);
  if (!r) return false;
  DATA.tracked_channels = r.tracked_channels;
  DATA.channel_posts = r.channel_posts;
  renderChannels();
  notice(done);
  return true;
}

async function addTrackedChannel() {
  const inp = $("channelInput");
  const channel = inp.value.trim();
  if (channel && (await channelAction({ action: "admin_add_channel", channel }, "✅ Канал добавлен"))) inp.value = "";
}

function removeTrackedChannel(channel) {
  if (confirm(`Больше не читать @${channel}?`)) channelAction({ action: "admin_remove_channel", channel }, "Канал убран");
}

const syncTrackedChannelsNow = () => channelAction({ action: "admin_sync_channels" }, "✅ Посты загружены");

loadData();
