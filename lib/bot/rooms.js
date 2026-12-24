"use strict";
// Room views of the bot: menus, block/floor lists, one room's day. Pure
// functions of (snapshot, state) returning { text, kb }.
const { tr, langOr, toNewUz } = require("./l10n");
const { app, clip, MAX_TEXT } = require("./ui");
const { clock, SLOTS } = require("../time");
const { isExam } = require("../schedule");
const { launchToken } = require("../auth");
const { esc } = require("../html");

const BLOCK_FLOORS = { A: [1, 2, 3, 4], B: [1, 2, 3, 4, 5, 6, 7], D: [1, 2, 3, 4] };
const CLASSROOM_TYPES = new Set(["PRACTICE", "LECTURE", "LANGUAGE_LAB", "COMPUTER"]);

/** The slot people care about now: the running one, the next one, or tomorrow's first. */
function currentSlot(lang = "uz", clk = clock()) {
  const t = tr(lang);
  if (clk.day !== 0) {
    for (const s of SLOTS) if (clk.mins >= s.startMins && clk.mins < s.endMins) return { day: clk.day, slot: s.id, live: true, today: true, note: t.ongoing(s.id, s.start, s.end) };
    for (const s of SLOTS) if (clk.mins < s.startMins) return { day: clk.day, slot: s.id, live: false, today: true, note: t.next(s.id, s.start, s.end) };
  }
  const day = clk.day === 0 || clk.day === 6 ? 1 : clk.day + 1;
  return { day, slot: SLOTS[0].id, live: false, today: false, note: t.ended(t.daysShort[day], SLOTS[0].start) };
}

function roomDay(snap, roomId, day) {
  const map = {};
  for (const e of (snap.events && snap.events[roomId]) || []) if (Number(e.d) === Number(day)) map[Number(e.s)] = e;
  return map;
}

function freeInfo(snap, roomId, day, slot, lang) {
  const t = tr(lang);
  const map = roomDay(snap, roomId, day);
  const next = SLOTS.find((s) => s.id > slot && map[s.id]);
  if (next) return { score: next.id - slot, restOfDay: false, text: t.freeUntil(next.start, next.id - slot) };
  return { score: 99, restOfDay: true, text: Object.keys(map).length ? t.freeEndDay : t.freeAllDay };
}

function floorStatus(snap, building, floor, day, slot, withOffices, lang) {
  const pool = snap.rooms.filter((r) => (building === "ALL" || r.building === building) && (floor === null || Number(r.floor) === Number(floor)));
  const teaching = pool.filter((r) => withOffices || CLASSROOM_TYPES.has(r.type || r.room_type || ""));
  const rooms = teaching.length ? teaching : pool;
  const free = [];
  const busy = [];
  for (const r of rooms) {
    const ev = roomDay(snap, r.id, day)[slot];
    if (ev) busy.push([r, ev]);
    else free.push([r, freeInfo(snap, r.id, day, slot, lang)]);
  }
  free.sort((a, b) => b[1].score - a[1].score || String(a[0].name).localeCompare(String(b[0].name)));
  return { free, busy, total: rooms.length };
}

function replyKeyboard(base, lang, uid) {
  const t = tr(lang);
  const L = {
    ru: ["🎓 Moodle & Оценки", "🔄 Перезапуск / Статус"],
    en: ["🎓 Moodle & Grades", "🔄 System Status / Fix"],
    uz: ["🎓 Moodle & Baholar", "🔄 Qayta yuklash / Holat"],
  }[langOr(lang)];
  // Reply-keyboard apps get no initData from Telegram, hence the signed token.
  const lt = launchToken(uid);
  return {
    keyboard: [
      [{ text: t.openApp, web_app: { url: `${app(base, lang)}${lt ? `&lt=${lt}` : ""}` } }],
      [{ text: t.findRoomsBtn }, { text: t.eventsBtn }],
      [{ text: t.mySchedBtn }, { text: L[0] }],
      [{ text: L[1] }, { text: t.helpBtn }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

const freeByBlock = (snap, cur, lang) => Object.fromEntries(["A", "B", "D"].map((b) => [b, floorStatus(snap, b, null, cur.day, cur.slot, false, lang)]));

function homeHub(snap, lang, base) {
  const t = tr(lang);
  const cur = currentSlot(lang);
  const by = freeByBlock(snap, cur, lang);
  const n = (b) => by[b].free.length;
  const L = {
    ru: ["🎓 Moodle · Дедлайны", "🗺 3D Карта УМЭД", "📦 Обмен · Lost&Found", "🚀 Гранты", "🌅 Сводка дня"],
    en: ["🎓 Moodle · Deadlines", "🗺 3D Campus Map", "📦 Swap · Lost&Found", "🚀 Grants", "🌅 My day"],
    uz: ["🎓 Moodle · Dedlayn", "🗺 3D Xarita", "📦 Almaşinuv · Topilma", "🚀 Grantlar", "🌅 Kun xulosasi"],
  }[langOr(lang)];
  const open = (text, tab) => ({ text, web_app: { url: app(base, lang, tab) } });
  return {
    text: [t.homeTitle, `⏱ <b>${cur.note}</b>`, "", t.homeStats(n("A") + n("B") + n("D"), n("A"), n("B"), n("D")), "", t.homeHint].join("\n"),
    kb: {
      inline_keyboard: [
        [open(t.openApp)],
        [{ text: L[4], callback_data: `m:digest:${lang}` }, { text: t.mySchedBtn, callback_data: `m:my:${lang}` }],
        [{ text: t.findRoomsBtn, callback_data: `m:pick:${lang}` }],
        [open(L[0], "moodle"), open("🧮 GPA · HEMIS", "gpa")],
        [open(L[1], "map"), open(L[2], "lf")],
        [{ text: t.teacherBtn, callback_data: `m:tprompt:${lang}` }, { text: t.studentBtn, callback_data: `m:sprompt:${lang}` }],
        [{ text: t.eventsBtn, callback_data: `m:events:${lang}` }, open(L[3], "opps")],
        [open(t.overlapBtn, "overlap")],
        ["uz", "ru", "en"].map((l) => ({ text: `${lang === l ? "✓ " : ""}${l.toUpperCase()}`, callback_data: `m:home:${l}` })),
      ],
    },
  };
}

function blockPicker(snap, lang, base) {
  const t = tr(lang);
  const cur = currentSlot(lang);
  const by = freeByBlock(snap, cur, lang);
  const row = (b) => `• <b>${b} blok</b> (1–${BLOCK_FLOORS[b].length}): 🟢 <b>${by[b].free.length}</b> / ${by[b].total}`;
  const btn = (icon, b) => ({ text: `${icon} ${b} (${by[b].free.length})`, callback_data: `v:${lang}:${b}:A:${cur.day}:${cur.slot}:0` });
  return {
    text: [t.pickBlockTitle, `⏱ <b>${cur.note}</b>`, "", row("A"), row("B"), row("D")].join("\n"),
    kb: {
      inline_keyboard: [
        [btn("🅰️", "A"), btn("🅱️", "B"), btn("🇩", "D")],
        [{ text: t.openApp, web_app: { url: app(base, lang) } }],
        [{ text: t.backHomeBtn, callback_data: `m:home:${lang}` }],
      ],
    },
  };
}

const encodeState = (st) => `v:${st.lang}:${st.building}:${st.floor === null ? "A" : st.floor}:${st.day}:${st.slot}:${st.offices ? 1 : 0}`;

function parseState(data) {
  // Old messages carry no language: v:B:3:1:2:0
  const m = /^v:(?:(uz|ru|en):)?(A|B|D|ALL):(A|\d+):([1-6]):([1-8])(?::([01]))?$/.exec(data);
  if (!m) return null;
  return { lang: m[1] || "uz", building: m[2] === "ALL" ? "B" : m[2], floor: m[3] === "A" ? null : Number(m[3]), day: Number(m[4]), slot: Number(m[5]), offices: m[6] === "1" };
}

const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

function blockKeyboard(st, rooms) {
  const t = tr(st.lang);
  const cur = currentSlot(st.lang);
  const go = (text, over) => ({ text, callback_data: encodeState({ ...st, ...over }) });
  const mark = (on, text, sep = " ") => (on ? `✓${sep}${text}` : `${text}`);
  return {
    inline_keyboard: [
      ["A", "B", "D"].map((b) => go(mark(st.building === b, `${b} blok`), { building: b, floor: null })),
      ...chunk([go(mark(st.floor === null, t.allFlBtn), { floor: null }), ...BLOCK_FLOORS[st.building].map((f) => go(mark(st.floor === f, f), { floor: f }))], 4),
      [1, 2, 3, 4, 5, 6].map((d) => go(mark(st.day === d, t.daysShort[d], ""), { day: d })),
      ...chunk(SLOTS.map((s) => go(mark(st.slot === s.id, `${s.id} (${s.start})`, ""), { slot: s.id })), 4),
      ...chunk(rooms.slice(0, 8).map((r) => ({ text: `🚪 ${r.name}`, callback_data: `rm:${st.lang}:${r.name}:${st.day}` })), 4),
      [{ text: t.backHomeBtn, callback_data: `m:home:${st.lang}` }, go(t.nowBtn, { day: cur.day, slot: cur.slot })],
    ],
  };
}

function blockView(snap, st) {
  const { lang, building: b } = st;
  const t = tr(lang);
  const slot = SLOTS.find((s) => s.id === st.slot) || SLOTS[0];
  const floors = BLOCK_FLOORS[b];
  const res = floorStatus(snap, b, st.floor, st.day, st.slot, st.offices, lang);
  const lines = [
    t.blockViewTitle(b, st.floor ? t.floorNum(st.floor) : t.allFloorsRange(floors[floors.length - 1])),
    `📅 <b>${t.daysFull[st.day]}</b>  ·  ⏰ <b>${t.pairWord(st.slot)} (${slot.start}–${slot.end})</b>`,
    t.freeBusyCount(res.free.length, res.busy.length),
    "",
  ];
  const cap = (r) => r.capacity || "?";
  const kind = (r) => t.typesShort[r.type] || "";
  let rooms = [];
  if (!st.floor) {
    const picks = res.free.filter(([, i]) => i.restOfDay).slice(0, 5);
    if (picks.length) lines.push(t.bestPicksHdr, `  ${picks.map(([r]) => `🟢 <code>${esc(r.name)}</code> (${cap(r)})`).join("   ")}`, "");
    const perFloor = floors.map((fl) => [fl, floorStatus(snap, b, fl, st.day, st.slot, st.offices, lang)]);
    const section = (detailed) => perFloor.flatMap(([fl, f]) => [
      t.floorHdr(fl, f.free.length, f.total),
      ...(!f.free.length ? [`  <i>${t.noFreeOnFloor}</i>`]
        : detailed ? f.free.map(([r, i]) => `  <code>${esc(r.name)}</code> — <b>${i.text}</b> <i>(${kind(r)}, ${cap(r)})</i>`)
        : [`  ${f.free.map(([r]) => `<code>${esc(r.name)}</code>`).join(" ")}`]),
      "",
    ]);
    const full = section(true);
    // An empty evening block does not fit into one message room by room.
    lines.push(...([...lines, ...full].join("\n").length <= MAX_TEXT ? full : section(false)));
  } else {
    lines.push(t.freeRoomsHdr(res.free.length));
    if (res.free.length) lines.push(...res.free.map(([r, i]) => `  🟢 <code>${esc(r.name)}</code> — <b>${i.text}</b>  <i>(${kind(r)} · ${cap(r)} ${t.seats})</i>`));
    else lines.push(`  <i>${t.noFreeOnFloor}</i>`);
    if (res.busy.length) {
      lines.push("", t.busyRoomsHdr(res.busy.length));
      lines.push(...res.busy.map(([r, e]) => `  🔴 <code>${esc(r.name)}</code> — ${esc(toNewUz(e.t || "—", lang))}${e.i ? ` <i>(${esc(toNewUz(e.i, lang))})</i>` : ""}`));
    }
    rooms = [...res.free, ...res.busy].map(([r]) => r);
  }
  return { text: clip(lines), kb: blockKeyboard(st, rooms) };
}

const EXAM = { ru: "ЭКЗАМЕН", en: "EXAM", uz: "IMTIHON" };

const STATUS_AGE = {
  ru: (m, n) => `${m} мин назад${n > 1 ? ` · подтвердили: ${n}` : ""}`,
  en: (m, n) => `${m} min ago${n > 1 ? ` · confirmed by ${n}` : ""}`,
  uz: (m, n) => `${m} daqiqa oldin${n > 1 ? ` · tasdiqladi: ${n}` : ""}`,
};

/** One room's day. `events` are live or snapshot events in compact form. */
function roomView(room, day, events, report, lang, nowMs = Date.now()) {
  const t = tr(lang);
  const cur = currentSlot(lang);
  const map = {};
  for (const e of events) if (Number(e.d) === Number(day)) map[Number(e.s)] = e;
  const lines = [t.roomTitle(esc(room.name), esc(room.building), room.floor || "?"), `📅 <b>${t.daysFull[day]}</b>`];
  if (report) {
    const badge = { open: t.crowdOpen, busy_students: t.crowdBusy, locked: t.crowdLocked }[report.status];
    const mins = Math.max(0, Math.round((nowMs - (report.updated_ms || nowMs)) / 60000));
    if (badge) lines.push(`👥 <b>${badge}</b> <i>(${STATUS_AGE[langOr(lang)](mins, report.confirmations || 1)})</i>`);
  }
  lines.push("");
  for (const s of SLOTS) {
    const now = day === cur.day && s.id === cur.slot ? " 👈" : "";
    const e = map[s.id];
    const head = `<code>${s.start}–${s.end}</code> (${t.pairWord(s.id)})`;
    if (!e) {
      lines.push(`🟢 ${head} — <b>${t.freeCaps}</b>${now}`);
      continue;
    }
    const exam = isExam(e.st);
    const badge = exam ? `📝 <b>${EXAM[langOr(lang)]}</b> · ` : String(e.st).toUpperCase() === "CONSULTATION" ? "💬 " : "";
    const online = String(e.lf || "").toUpperCase() === "ONLINE" ? " 🌐" : "";
    const topic = String(e.ln || "").trim() ? `\n     <i>📖 ${esc(toNewUz(e.ln, lang))}</i>` : "";
    lines.push(`${exam ? "📝" : "🔴"} ${head}${now}\n     ${badge}<b>${esc(toNewUz(e.t || "—", lang))}</b>${online} · <i>${esc(toNewUz(e.i || "", lang))}</i>${topic}`);
  }
  const report2 = (text, status) => ({ text, callback_data: `cr:${lang}:${room.name}:${status}` });
  return {
    text: lines.join("\n"),
    kb: {
      inline_keyboard: [
        [1, 2, 3, 4, 5, 6].map((d) => ({ text: `${day === d ? "✓" : ""}${t.daysShort[d]}`, callback_data: `rm:${lang}:${room.name}:${d}` })),
        [report2(t.crowdOpen, "open"), report2(t.crowdBusy, "busy_students"), report2(t.crowdLocked, "locked")],
        ...(BLOCK_FLOORS[room.building] ? [[{ text: `← ${room.building} blok`, callback_data: `v:${lang}:${room.building}:${room.floor || "A"}:${day}:${cur.slot}:0` }]] : []),
        [{ text: t.backHomeBtn, callback_data: `m:home:${lang}` }],
      ],
    },
  };
}

/** "в705", "B 705", "705" -> room */
function findRoom(snap, text) {
  const latin = { А: "A", В: "B", Б: "B", С: "C", Д: "D", Е: "E" };
  const q = String(text).toUpperCase().replace(/[АВБСДЕ]/g, (c) => latin[c]).replace(/[\s-]/g, "");
  if (!q || q.length > 20) return null;
  const same = (v) => String(v || "").toUpperCase().replace(/[\s-]/g, "") === q;
  return snap.rooms.find((r) => same(r.name)) || snap.rooms.find((r) => same(r.number)) || null;
}

module.exports = { currentSlot, floorStatus, replyKeyboard, homeHub, blockPicker, blockView, parseState, roomView, findRoom };
