"use strict";
// "Is everything working?" - real checks, not reassurance.
const { fetchLive } = require("../upstream");
const { countEvents } = require("../snapshot");
const { tashkentStamp } = require("../time");
const { app } = require("./ui");
const { esc } = require("../html");

const T = {
  ru: { title: "🔄 <b>Состояние системы</b>", live: "Сервер расписания университета", up: "🟢 отвечает", down: "🔴 не отвечает — работаем на сохранённых данных", data: "Сохранённое расписание", rooms: "аудиторий", teachers: "преподавателей", classes: "занятий", week: "неделя", hint: "Если Mini App открывается со старыми данными, закройте его и откройте заново кнопкой ниже.", home: "← Главное меню", app: "📱 Открыть Mini App" },
  uz: { title: "🔄 <b>Tizim holati</b>", live: "Universitet jadval serveri", up: "🟢 işlayapti", down: "🔴 javob bermayapti — saqlangan ma'lumotlar işlatilmoqda", data: "Saqlangan jadval", rooms: "xona", teachers: "õqituvçi", classes: "dars", week: "hafta", hint: "Mini App eski ma'lumot bilan oçilsa, uni yopib, quyidagi tugma orqali qayta oçing.", home: "← Asosiy menyu", app: "📱 Mini App'ni oçiş" },
  en: { title: "🔄 <b>System status</b>", live: "University timetable server", up: "🟢 responding", down: "🔴 not responding — using saved data", data: "Saved timetable", rooms: "rooms", teachers: "teachers", classes: "classes", week: "week of", hint: "If the Mini App shows old data, close it and open it again with the button below.", home: "← Main menu", app: "📱 Open the Mini App" },
};

async function isUpstreamAlive() {
  try {
    const r = await fetchLive("/public/timetable/v1/slots/by/academic/year", { academic_year_id: "null" }, "uz", { timeoutMs: 6000 });
    return Boolean(r);
  } catch (_) {
    return false; // that is the answer, not an error
  }
}

async function statusView(snap, lang, base) {
  const t = T[lang] || T.uz;
  const alive = await isUpstreamAlive();
  return {
    text: [
      t.title, "", `📡 ${t.live}: <b>${alive ? t.up : t.down}</b>`,
      `🗂 ${t.data}: <code>${snap.updated_at ? tashkentStamp(snap.updated_at).slice(0, 16) : "—"}</code> (${t.week} <code>${esc(snap.week_monday || "—")}</code>)`,
      `   ${(snap.rooms || []).length} ${t.rooms} · ${(snap.teachers || []).length} ${t.teachers} · ${countEvents(snap.events)} ${t.classes}`,
      "", `💡 ${t.hint}`,
    ].join("\n"),
    kb: { inline_keyboard: [[{ text: t.app, web_app: { url: app(base, lang) } }], [{ text: t.home, callback_data: `m:home:${lang}` }]] },
  };
}

module.exports = { statusView, T };
