"use strict";
// Command menu shown by Telegram, per interface language.
const NAMES = ["start", "digest", "today", "week", "rooms", "deadlines", "grades", "exams", "gpa", "events", "notify", "tickets", "feedback", "help"];

const DESCRIPTIONS = {
  ru: ["Главное меню", "Сводка дня", "Пары на сегодня", "Расписание на неделю", "Свободные аудитории", "Дедлайны Moodle", "Оценки Moodle", "Ближайшие экзамены", "GPA из HEMIS", "Мероприятия", "Настройки уведомлений", "Мои обращения", "Написать в поддержку", "Помощь"],
  uz: ["Asosiy menyu", "Kun xulosasi", "Bugungi darslar", "Haftalik jadval", "Bõş xonalar", "Moodle dedlaynlari", "Moodle baholari", "Yaqin imtihonlar", "HEMIS GPA", "Tadbirlar", "Bildirişnoma sozlamalari", "Mening murojaatlarim", "Murojaat yuboriş", "Yordam"],
  en: ["Main menu", "My day", "Today's classes", "Weekly schedule", "Free classrooms", "Moodle deadlines", "Moodle grades", "Upcoming exams", "GPA from HEMIS", "Campus events", "Notification settings", "My requests", "Contact support", "Help"],
};

const list = (lang) => NAMES.map((command, i) => ({ command, description: DESCRIPTIONS[lang][i] }));

module.exports = { NAMES, DESCRIPTIONS, SETUP_COMMANDS: { default: list("uz"), ru: list("ru"), uz: list("uz"), en: list("en") } };
