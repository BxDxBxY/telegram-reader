/* ─── FEEDBACK AS TICKETS: send, follow the status, answer the administration ─── */
const TICKET_CATEGORIES = ["suggestion", "bug", "question", "schedule", "other"];
const TICKET_COLORS = { new: "#38bdf8", in_progress: "#f59e0b", answered: "#10b981", closed: "#94a3b8" };
const FB_DRAFT_KEY = "uwed_feedback_draft";
let myTickets = null; // null = not loaded yet
let fbSending = false;

function setFbRating(val) {
  haptic("light");
  STATE.fbRating = val;
  document.querySelectorAll("#fbStarsRow .star-btn").forEach((btn, idx) => btn.classList.toggle("active", idx + 1 === val));
}

function setFbCategory(cat) {
  haptic("light");
  STATE.fbCategory = cat;
  renderFbCategories();
}

function renderFbCategories() {
  const cur = STATE.fbCategory || "suggestion";
  document.getElementById("fbCategoryRow").innerHTML = TICKET_CATEGORIES
    .map((c) => `<button type="button" class="pill pill-sm ${c === cur ? "active" : ""}" onclick="setFbCategory('${c}')">${T().ticketCategories[c]}</button>`)
    .join("");
}

function requestTelegramContact() {
  haptic("medium");
  const input = document.getElementById("fbContactInput");
  if (!tg || typeof tg.requestContact !== "function") return input.focus();
  tg.requestContact((shared, res) => {
    const c = shared && res && res.responseUnsafe && res.responseUnsafe.contact;
    if (!c || !c.phone_number) return;
    localStorage.setItem("uwed_user_phone", c.phone_number);
    input.value = c.phone_number;
  });
}

function openFeedbackTab() {
  const box = document.getElementById("fbMessageInput");
  if (!box.value) box.value = localStorage.getItem(FB_DRAFT_KEY) || "";
  renderFbCategories();
  renderMyTickets();
  loadMyTickets();
}

function setFbStatus(text, isError = false) {
  const st = document.getElementById("fbStatusMsg");
  st.textContent = text;
  st.style.color = isError ? "#fb7185" : "#34d399";
  st.style.display = text ? "block" : "none";
}

async function submitFeedback() {
  const box = document.getElementById("fbMessageInput");
  const message = box.value.trim();
  const phone = document.getElementById("fbContactInput").value.trim();
  if (!message) return box.focus();
  if (fbSending) return;
  haptic("medium");
  localStorage.setItem("uwed_user_phone", phone);
  fbSending = true;
  setFbStatus("⏳…");
  try {
    const res = await api("/api/telemetry", { body: {
      action: "submit_feedback",
      detail: message.slice(0, 80),
      feedback: { rating: STATE.fbRating, category: STATE.fbCategory || "suggestion", phone, message },
    } });
    if (!res.success) throw new ApiError(res.error === "too_many_requests" ? "busy" : "server");
    box.value = "";
    localStorage.removeItem(FB_DRAFT_KEY);
    setFbStatus(res.ticket ? T().ticketCreated(res.ticket.no) : T().fbSuccess);
    if (res.ticket) myTickets = [res.ticket, ...(myTickets || []).filter((x) => x.id !== res.ticket.id)];
    renderMyTickets();
  } catch (e) {
    localStorage.setItem(FB_DRAFT_KEY, message); // nothing the user typed is lost
    setFbStatus(`⚠️ ${apiErrorText(e)} ${T().fbDraftKept}`, true);
  } finally {
    fbSending = false;
  }
}

async function loadMyTickets() {
  try {
    const res = await api("/api/telemetry", { body: { action: "my_tickets" } });
    if (Array.isArray(res.tickets)) myTickets = res.tickets;
  } catch (e) {
    console.warn("tickets not loaded:", e.code || e);
    myTickets = myTickets || [];
  }
  renderMyTickets();
}

function ticketHtml(k) {
  const t = T();
  const color = TICKET_COLORS[k.status] || TICKET_COLORS.new;
  const thread = (k.messages || [])
    .map((m) => `<div class="ticket-msg ${m.from === "admin" ? "from-admin" : ""}"><b>${m.from === "admin" ? t.ticketAdmin : t.ticketYou}</b> <span>${esc(m.ts)}</span><div>${esc(m.text)}</div></div>`)
    .join("");
  const reply = STATE.verified
    ? `<div style="display:flex;gap:6px;margin-top:8px;">
         <input type="text" class="search-input" id="reply_${esc(k.id)}" maxlength="1000" style="padding-left:12px;" placeholder="${esc(t.ticketReplyPh)}" onkeydown="if(event.key==='Enter') replyToMyTicket(${jsArg(k.id)})" />
         <button class="btn-sm" onclick="replyToMyTicket(${jsArg(k.id)})">➤</button>
       </div>`
    : "";
  return `
    <details class="panel ticket" ${k.status === "answered" ? "open" : ""}>
      <summary>
        <span class="ticket-status" style="color:${color};border-color:${color};">${t.ticketStatuses[k.status] || esc(k.status)}</span>
        <span class="ticket-title">#${esc(k.no)} · ${esc(k.message.slice(0, 60))}</span>
      </summary>
      <div class="ticket-msg"><b>${t.ticketCategories[k.category] || esc(k.category)}</b> <span>${esc(k.ts)}</span><div>${esc(k.message)}</div></div>
      ${thread}
      ${reply}
    </details>`;
}

function renderMyTickets() {
  const box = document.getElementById("myTicketsBox");
  if (!box) return;
  const t = T();
  if (myTickets === null) box.innerHTML = `<div class="empty-msg">⏳ ${t.loading}</div>`;
  else if (!myTickets.length) box.innerHTML = `<div class="empty-msg">${t.ticketNone}</div>`;
  else box.innerHTML = myTickets.map(ticketHtml).join("");
}

async function replyToMyTicket(id) {
  const input = document.getElementById(`reply_${id}`);
  const text = input.value.trim();
  if (!text) return input.focus();
  haptic("medium");
  input.disabled = true;
  try {
    const res = await api("/api/telemetry", { body: { action: "ticket_reply", ticket_id: id, text } });
    if (!res.success) throw new ApiError("server");
    myTickets = res.tickets || myTickets;
    renderMyTickets();
    showToast(T().ticketReplySent);
  } catch (e) {
    input.disabled = false;
    showToast(`⚠️ ${apiErrorText(e)}`);
  }
}
