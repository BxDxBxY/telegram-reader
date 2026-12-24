"use strict";
// Bot texts for rooms, schedules and menus. Personal/account texts: texts.js.

function getMaintenanceMessage(lang = "uz") {
  if (lang === "ru") {
    return (
      `🛠 <b>UWED Helpdesk • Технические работы</b>\n\n` +
      `Уважаемые студенты и пользователи!\n\n` +
      `В настоящий момент на серверах сервиса проводятся <b>плановые технические работы и обновление системы</b>.\n` +
      `В связи с этим бот временно приостановил ответы на запросы.\n\n` +
      `⏳ Совсем скоро бот вернётся в полноценный режим работы с обновлёнными функциями.\n` +
      `<i>Приносим извинения за временные неудобства и благодарим за понимание!</i>\n\n` +
      `⚡️ <b>Служба технической поддержки UWED Helpdesk</b>`
    );
  }
  if (lang === "en") {
    return (
      `🛠 <b>UWED Helpdesk • Scheduled Maintenance</b>\n\n` +
      `Dear students and users!\n\n` +
      `We are currently performing <b>scheduled system maintenance and upgrades</b>.\n` +
      `During this period, bot responses are temporarily paused.\n\n` +
      `⏳ The service will resume shortly with enhanced features.\n` +
      `<i>We apologize for any inconvenience and appreciate your patience!</i>\n\n` +
      `⚡️ <b>UWED Helpdesk Operations</b>`
    );
  }
  return (
    `🛠 <b>UWED Helpdesk • Texnik profilaktika</b>\n\n` +
    `Hurmatli talabalar va foydalanuvçilar!\n\n` +
    `Hozirda servis serverlarida <b>rejaviy texnik sozlaş hamda tizimni yangilaş işlari</b> olib borilmoqda.\n` +
    `Şu sababli bot faoliyati vaqtinça çeklangan.\n\n` +
    `⏳ Tez orada yangilangan imkoniyatlar bilan tõliq formatda qayta işga tuşiriladi.\n` +
    `<i>Keltirilgan vaqtinçalik noqulayliklar uçun uzr sõraymiz va sabringiz uçun rahmat!</i>\n\n` +
    `⚡️ <b>UWED Helpdesk Texnik Xizmati</b>`
  );
}

function toNewUz(str, lang = "uz") {
  if (!str || lang !== "uz") return str;
  return String(str)
    .replace(/O['‘ʻʼ`]/g, "Õ")
    .replace(/o['‘ʻʼ`]/g, "õ")
    .replace(/G['‘ʻʼ`]/g, "Ğ")
    .replace(/g['‘ʻʼ`]/g, "ğ")
    .replace(/Sh/g, "Ş")
    .replace(/SH/g, "Ş")
    .replace(/sh/g, "ş")
    .replace(/Ch/g, "Ç")
    .replace(/CH/g, "Ç")
    .replace(/ch/g, "ç")
    .replace(/Ꞑ/g, "NG")
    .replace(/ꞑ/g, "ng");
}

const L10N = {
  uz: {
    openApp: "📱 UWED Helpdesk (Mini App)",
    findRoomsBtn: "🟢 Bõş xonalarni topiş",
    eventsBtn: "🗓 Tadbirlar (Events)",
    overlapBtn: "🤝 Umumiy bõş vaqt",
    mySchedBtn: "🔔 Mening jadvalim",
    teacherBtn: "👨‍🏫 Õqituvçi",
    studentBtn: "🎓 Talaba",
    helpBtn: "ℹ️ Yordam",
    shareContactBtn: "📞 Kontakt ulasiş",
    feedbackBtn: "💬 Taklif va Fikr",
    homeTitle: "✨ <b>UWED Helpdesk • JIDU</b>",
    homeStats: (freeTotal, aFree, bFree, dFree) =>
      `🟢 Hozir universitetda <b>${freeTotal} ta bõş auditoriya</b> bor:\n` +
      `   <code>A blok: ${aFree}</code>  ·  <code>B blok: ${bFree}</code>  ·  <code>D blok: ${dFree}</code>`,
    homeHint: "👇 <i>Kerakli bõlimni tanlang yoki xona / ustoz / talaba ID raqamini yozing:</i>",
    helpText:
      `ℹ️ <b>Qisqa qõllanma (UWED Helpdesk):</b>\n\n` +
      `1️⃣ <b>Mini App</b> — «📱 UWED Helpdesk» tugmasini bosing (xonalar, ustoz radari, umumiy oyna, tadbirlar).\n` +
      `2️⃣ <b>Bõş xona</b> — «🟢 Bõş xonalarni topiş» tugmasidan A, B yoki D blokni tanlang.\n` +
      `3️⃣ <b>Tezkor qidiruv</b> — Çatga xona (<code>B-705</code>), õqituvçi (<code>Abdunabiev</code>) yoki talaba ID (<code>3502311...</code>) yozing.\n` +
      `4️⃣ <b>Buyruqlar</b> — /events (Tadbirlar), /my (Mening jadvalim), <code>!fikr matn</code> (Fikr qoldiriş).`,
    pickBlockTitle: "🏢 <b>Qaysi õquv binosini kõramiz?</b>\n<i>Blokni tanlang:</i>",
    bestPicksHdr: "🔥 <b>ENG QULAY (kun oxirigaça bõş):</b>",
    floorHdr: (fl, freeCnt, total) => `🪜 <b>${fl}-QAVAT</b>  ·  🟢 <b>${freeCnt}</b> / ${total} bõş`,
    blockViewTitle: (b, flTitle) => `🏢 <b>${b} BLOK  ·  ${flTitle}</b>`,
    allFloorsRange: (maxFl) => `1–${maxFl} qavatlar`,
    floorNum: (fl) => `${fl}-qavat`,
    freeBusyCount: (f, b) => `🟢 Bõş: <b>${f}</b>   🔴 Band: <b>${b}</b>`,
    freeRoomsHdr: (n) => `🟢 <b>BÕŞ XONALAR (${n}):</b>`,
    busyRoomsHdr: (n) => `🔴 <b>BAND XONALAR (${n}):</b>`,
    noFreeOnFloor: "Bõş õquv xonalari yõq",
    seats: "õrin",
    freeAllDay: "Kun bõyi bõş",
    freeEndDay: "Kun oxirigaça",
    freeUntil: (t, n) => `${t} gaça (${n} j.)`,
    allFlBtn: "Barça qav.",
    nowBtn: "⚡ Hozir",
    backHomeBtn: "← Asosiy menyu",
    backBlockBtn: "← Bloklar",
    pairWord: (id) => `${id}-juftlik`,
    pairShort: (id, t) => `${id}-j (${t})`,
    roomTitle: (name, b, fl) => `🚪 <b>Auditoriya <code>${name}</code></b> (${b} blok, ${fl}-qavat)`,
    freeCaps: "BÕŞ",
    ongoing: (id, st, et) => `Hozir ${id}-juftlik (${st}–${et})`,
    next: (id, st, et) => `Keyingi: ${id}-juftlik (${st}–${et})`,
    ended: (d, st) => `Darslar tugadi • ${d}, 1-juftlik (${st})`,
    notFound: (q) => `😕 «<b>${q}</b>» topilmadi.\nMisol: <code>B-705</code>, <code>Abdunabiev</code> yoki <code>3502311...</code>`,
    searchResults: (q) => `🔎 «<b>${q}</b>» bõyiça natijalar (ustiga bosing):`,
    teacherPrompt: "👨‍🏫 <b>Õqituvçi radari va qidiruvi</b>\n\nÕqituvçining familiyasi yoki ismini çatga yozing (masalan: <code>Abdunabiev</code>, <code>Nosirov</code>):",
    studentPrompt: "🎓 <b>Talaba jadvali</b>\n\nTalaba HEMIS ID raqamini çatga yozing (masalan: <code>350231100133</code>):",
    studentWord: "Talaba",
    teacherWord: "Õqituvçi",
    contactSaved: "✅ Rahmat! Telefon raqamingiz saqlandi.",
    feedbackPrompt:
      "💬 <b>Taklif va Fikr-mulohaza</b>\n\nXabaringizni <code>!fikr ...</code> kõrinişida yozing yoki Mini App içidagi <b>Fikrlar</b> bõlimidan yuboring!",
    feedbackSaved: "✅ Rahmat! Fikringiz saqlandi.",
    radarBusy: (slot, et, rm, subj) => `📍 <b>HOZIR DARSDA (${slot}-j., ${et} gaça):</b> <code>${rm}</code> · ${toNewUz(subj, "uz")}`,
    radarFreeNext: (slot, st, rm, subj) => `☕ <b>HOZIR BÕŞ (OYNA)</b> · Keyingi: ${slot}-j. (${st}) <code>${rm}</code> (${toNewUz(subj, "uz")})`,
    radarDone: "🏠 <b>Bugun boşqa darslar yõq</b> (kun oxirigaça bõş)",
    subBtn: "🔔 Mening jadvalim qiliş",
    subSaved: "✅ Jadval saqlandi! Endi /my orqali 1 bosişda oçişingiz mumkin.",
    noMySched: "🔔 Siz hali şaxsiy jadvalingizni tanlamagansiz.\n\nÇatga <b>HEMIS ID</b> raqamingizni yoki familiyangizni yozing va <b>«🔔 Mening jadvalim qiliş»</b> tugmasini bosing!",
    icsBtn: "📅 Kalendarga yuklaş (.ics)",
    crowdOpen: "✅ Oçiq",
    crowdBusy: "👥 Talabalar",
    crowdLocked: "🔒 Qulflangan",
    eventsTitle: "🗓 <b>JIDU Tadbirlari va E’lonlar (Telegram Channels):</b>",
    daysShort: { 1: "Du", 2: "Se", 3: "Ço", 4: "Pa", 5: "Ju", 6: "Şa" },
    daysFull: {
      1: "Duşanba",
      2: "Seşanba",
      3: "Çorşanba",
      4: "Payşanba",
      5: "Juma",
      6: "Şanba",
    },
    typesShort: {
      LECTURE: "Ma’ruza",
      PRACTICE: "Amaliy",
      COMPUTER: "Komp.",
      LANGUAGE_LAB: "Ling.",
      OFFICE: "Ofis",
      SPORT_CENTER: "Sport",
      UNIMPORTANT: "Xona",
    },
  },
  ru: {
    openApp: "📱 UWED Helpdesk (Mini App)",
    findRoomsBtn: "🟢 Найти пустую аудиторию",
    eventsBtn: "🗓 Мероприятия (Афиша)",
    overlapBtn: "🤝 Общие окна с другом",
    mySchedBtn: "🔔 Моё расписание",
    teacherBtn: "👨‍🏫 Преподаватель",
    studentBtn: "🎓 Студент",
    helpBtn: "ℹ️ Помощь",
    shareContactBtn: "📞 Поделиться контактом",
    feedbackBtn: "💬 Оставить отзыв",
    homeTitle: "✨ <b>UWED Helpdesk • УМЭД</b>",
    homeStats: (freeTotal, aFree, bFree, dFree) =>
      `🟢 Сейчас свободно <b>${freeTotal} учебных аудиторий</b>:\n` +
      `   <code>Блок A: ${aFree}</code>  ·  <code>Блок B: ${bFree}</code>  ·  <code>Блок D: ${dFree}</code>`,
    homeHint: "👇 <i>Выберите действие ниже или просто напишите номер кабинета / фамилию / ID:</i>",
    helpText:
      `ℹ️ <b>Как пользоваться UWED Helpdesk:</b>\n\n` +
      `1️⃣ <b>Mini App</b> — нажмите «📱 UWED Helpdesk» (аудитории, радар преподавателей, общие окна, афиша).\n` +
      `2️⃣ <b>Пустые кабинеты</b> — нажмите «🟢 Найти пустую аудиторию» и выберите корпус A, B или D.\n` +
      `3️⃣ <b>Быстрый поиск</b> — напишите в чат кабинет (<code>B-705</code>), фамилию учителя (<code>Abdunabiev</code>) или ID студента (<code>3502311...</code>).\n` +
      `4️⃣ <b>Команды</b> — /events (Мероприятия), /my (Моё расписание), <code>!отзыв текст</code>.`,
    pickBlockTitle: "🏢 <b>Какой корпус проверяем?</b>\n<i>Выберите блок:</i>",
    bestPicksHdr: "🔥 <b>ЛУЧШИЕ ВАРИАНТЫ (свободны до конца дня):</b>",
    floorHdr: (fl, freeCnt, total) => `🪜 <b>${fl} ЭТАЖ</b>  ·  🟢 <b>${freeCnt}</b> из ${total} своб.`,
    blockViewTitle: (b, flTitle) => `🏢 <b>БЛОК ${b}  ·  ${flTitle}</b>`,
    allFloorsRange: (maxFl) => `1–${maxFl} этажи`,
    floorNum: (fl) => `${fl} этаж`,
    freeBusyCount: (f, b) => `🟢 Свободно: <b>${f}</b>   🔴 Занято: <b>${b}</b>`,
    freeRoomsHdr: (n) => `🟢 <b>СВОБОДНЫЕ АУДИТОРИИ (${n}):</b>`,
    busyRoomsHdr: (n) => `🔴 <b>ЗАНЯТЫЕ АУДИТОРИИ (${n}):</b>`,
    noFreeOnFloor: "Нет свободных учебных аудиторий",
    seats: "м.",
    freeAllDay: "Весь день",
    freeEndDay: "До конца дня",
    freeUntil: (t, n) => `до ${t} (${n} п.)`,
    allFlBtn: "Все эт.",
    nowBtn: "⚡ Сейчас",
    backHomeBtn: "← Главное меню",
    backBlockBtn: "← К блокам",
    pairWord: (id) => `${id}-пара`,
    pairShort: (id, t) => `${id}п (${t})`,
    roomTitle: (name, b, fl) => `🚪 <b>Аудитория <code>${name}</code></b> (Блок ${b}, ${fl} этаж)`,
    freeCaps: "СВОБОДНО",
    ongoing: (id, st, et) => `Идёт ${id}-пара (${st}–${et})`,
    next: (id, st, et) => `Следующая: ${id}-пара (${st}–${et})`,
    ended: (d, st) => `Пары закончились • ${d}, 1-пара (${st})`,
    notFound: (q) => `😕 «<b>${q}</b>» не найдено.\nПример: <code>B-705</code>, <code>Abdunabiev</code> или <code>3502311...</code>`,
    searchResults: (q) => `🔎 Найдено по запросу «<b>${q}</b>» (нажмите):`,
    teacherPrompt: "👨‍🏫 <b>Радар и поиск преподавателя</b>\n\nНапишите фамилию или имя преподавателя в чат (например: <code>Abdunabiev</code>, <code>Nosirov</code>):",
    studentPrompt: "🎓 <b>Расписание студента</b>\n\nНапишите HEMIS ID студента в чат (например: <code>350231100133</code>):",
    studentWord: "Студент",
    teacherWord: "Преподаватель",
    contactSaved: "✅ Спасибо! Ваш номер телефона сохранён.",
    feedbackPrompt:
      "💬 <b>Отзывы и Предложения</b>\n\nНапишите <code>!отзыв ваш текст</code> или откройте вкладку <b>Отзыв</b> в Mini App!",
    feedbackSaved: "✅ Спасибо! Ваш отзыв сохранён.",
    radarBusy: (slot, et, rm, subj) => `📍 <b>СЕЙЧАС НА ПАРЕ (${slot}-пара, до ${et}):</b> ауд. <code>${rm}</code> · ${subj}`,
    radarFreeNext: (slot, st, rm, subj) => `☕ <b>СЕЙЧАС ОКНО (свободен)</b> · След. пара: ${slot}-пара (${st}) в <code>${rm}</code> (${subj})`,
    radarDone: "🏠 <b>На сегодня пар больше нет</b> (свободен до конца дня)",
    subBtn: "🔔 Сделать моим расписанием",
    subSaved: "✅ Расписание закреплено! Теперь оно доступно в 1 клик по команде /my.",
    noMySched: "🔔 У вас ещё не закреплено личное расписание.\n\nНапишите свой <b>HEMIS ID</b> или фамилию в чат и нажмите <b>«🔔 Сделать моим расписанием»</b>!",
    icsBtn: "📅 В календарь телефона (.ics)",
    crowdOpen: "✅ Открыто",
    crowdBusy: "👥 Сидят студенты",
    crowdLocked: "🔒 Закрыто",
    eventsTitle: "🗓 <b>Афиша и Мероприятия УМЭД (из ТГ-каналов):</b>",
    daysShort: { 1: "Пн", 2: "Вт", 3: "Ср", 4: "Чт", 5: "Пт", 6: "Сб" },
    daysFull: {
      1: "Понедельник",
      2: "Вторник",
      3: "Среда",
      4: "Четверг",
      5: "Пятница",
      6: "Суббота",
    },
    typesShort: {
      LECTURE: "Лекц.",
      PRACTICE: "Практ.",
      COMPUTER: "Комп.",
      LANGUAGE_LAB: "Линг.",
      OFFICE: "Офис",
      SPORT_CENTER: "Спорт",
      UNIMPORTANT: "Пом.",
    },
  },
  en: {
    openApp: "📱 UWED Helpdesk (Mini App)",
    findRoomsBtn: "🟢 Find Free Classroom",
    eventsBtn: "🗓 Campus Events",
    overlapBtn: "🤝 Friend Overlap Finder",
    mySchedBtn: "🔔 My Schedule",
    teacherBtn: "👨‍🏫 Teacher",
    studentBtn: "🎓 Student",
    helpBtn: "ℹ️ Help",
    shareContactBtn: "📞 Share Contact",
    feedbackBtn: "💬 Send Feedback",
    homeTitle: "✨ <b>UWED Helpdesk • Smart Campus</b>",
    homeStats: (freeTotal, aFree, bFree, dFree) =>
      `🟢 Currently <b>${freeTotal} classrooms available</b>:\n` +
      `   <code>Block A: ${aFree}</code>  ·  <code>Block B: ${bFree}</code>  ·  <code>Block D: ${dFree}</code>`,
    homeHint: "👇 <i>Choose an option below or type any room code / surname / student ID:</i>",
    helpText:
      `ℹ️ <b>Quick Guide (UWED Bot):</b>\n\n` +
      `1️⃣ <b>Mini App</b> — Tap "📱 Open Smart App" for rooms, teacher radar, friend overlap & events.\n` +
      `2️⃣ <b>Free Rooms</b> — Tap "🟢 Find Free Classroom" and select Block A, B, or D.\n` +
      `3️⃣ <b>Instant Search</b> — Type a room (<code>B-705</code>), teacher (<code>Abdunabiev</code>), or student ID (<code>3502311...</code>) directly in chat.\n` +
      `4️⃣ <b>Commands</b> — /events (Campus Events), /my (My Schedule), <code>!feedback idea</code>.`,
    pickBlockTitle: "🏢 <b>Select a Campus Building:</b>",
    bestPicksHdr: "🔥 <b>BEST PICKS (free for the rest of the day):</b>",
    floorHdr: (fl, freeCnt, total) => `🪜 <b>FLOOR ${fl}</b>  ·  🟢 <b>${freeCnt}</b> of ${total} free`,
    blockViewTitle: (b, flTitle) => `🏢 <b>BLOCK ${b}  ·  ${flTitle}</b>`,
    allFloorsRange: (maxFl) => `Floors 1–${maxFl}`,
    floorNum: (fl) => `Floor ${fl}`,
    freeBusyCount: (f, b) => `🟢 Available: <b>${f}</b>   🔴 Occupied: <b>${b}</b>`,
    freeRoomsHdr: (n) => `🟢 <b>AVAILABLE ROOMS (${n}):</b>`,
    busyRoomsHdr: (n) => `🔴 <b>OCCUPIED ROOMS (${n}):</b>`,
    noFreeOnFloor: "No available classrooms",
    seats: "seats",
    freeAllDay: "Free all day",
    freeEndDay: "Rest of day",
    freeUntil: (t, n) => `until ${t} (${n} sl.)`,
    allFlBtn: "All fl.",
    nowBtn: "⚡ Now",
    backHomeBtn: "← Main Menu",
    backBlockBtn: "← Buildings",
    pairWord: (id) => `Slot ${id}`,
    pairShort: (id, t) => `S${id} (${t})`,
    roomTitle: (name, b, fl) => `🚪 <b>Room <code>${name}</code></b> (Block ${b}, Floor ${fl})`,
    freeCaps: "AVAILABLE",
    ongoing: (id, st, et) => `Ongoing: Slot ${id} (${st}–${et})`,
    next: (id, st, et) => `Next: Slot ${id} (${st}–${et})`,
    ended: (d, st) => `Classes ended • ${d}, Slot 1 (${st})`,
    notFound: (q) => `😕 No match for "<b>${q}</b>".\nTry: <code>B-705</code>, <code>Abdunabiev</code>, or <code>3502311...</code>`,
    searchResults: (q) => `🔎 Results for "<b>${q}</b>" (tap to view):`,
    teacherPrompt: "👨‍🏫 <b>Teacher Radar & Search</b>\n\nType the teacher's surname or name in chat (e.g., <code>Abdunabiev</code>, <code>Nosirov</code>):",
    studentPrompt: "🎓 <b>Student Schedule</b>\n\nType the student's HEMIS ID in chat (e.g., <code>350231100133</code>):",
    studentWord: "Student",
    teacherWord: "Teacher",
    contactSaved: "✅ Thank you! Your phone number has been saved.",
    feedbackPrompt:
      "💬 <b>Feedback & Ideas</b>\n\nSend <code>!feedback your text</code> or use the <b>Feedback</b> tab inside the Mini App!",
    feedbackSaved: "✅ Thank you! Your feedback has been saved.",
    radarBusy: (slot, et, rm, subj) => `📍 <b>IN CLASS NOW (Slot ${slot}, until ${et}):</b> Room <code>${rm}</code> · ${subj}`,
    radarFreeNext: (slot, st, rm, subj) => `☕ <b>CURRENTLY FREE (WINDOW)</b> · Next: Slot ${slot} (${st}) in <code>${rm}</code> (${subj})`,
    radarDone: "🏠 <b>No more classes today</b> (free for the rest of the day)",
    subBtn: "🔔 Pin as My Schedule",
    subSaved: "✅ Schedule pinned! Access it anytime with 1 tap via /my.",
    noMySched: "🔔 You haven't pinned a personal schedule yet.\n\nType your <b>HEMIS ID</b> or surname in chat and tap <b>\"🔔 Pin as My Schedule\"</b>!",
    icsBtn: "📅 Export to Calendar (.ics)",
    crowdOpen: "✅ Open",
    crowdBusy: "👥 Students",
    crowdLocked: "🔒 Locked",
    eventsTitle: "🗓 <b>UWED Campus Events (from Telegram Channels):</b>",
    daysShort: { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat" },
    daysFull: {
      1: "Monday",
      2: "Tuesday",
      3: "Wednesday",
      4: "Thursday",
      5: "Friday",
      6: "Saturday",
    },
    typesShort: {
      LECTURE: "Lect.",
      PRACTICE: "Sem.",
      COMPUTER: "Comp.",
      LANGUAGE_LAB: "Lang.",
      OFFICE: "Office",
      SPORT_CENTER: "Sport",
      UNIMPORTANT: "Room",
    },
  },
};

const langOr = (l) => (L10N[l] ? l : "uz");
const tr = (l) => L10N[langOr(l)];

module.exports = { L10N, tr, langOr, toNewUz, getMaintenanceMessage };
