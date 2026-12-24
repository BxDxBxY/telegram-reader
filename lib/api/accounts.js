"use strict";
// Moodle, HEMIS and the lost & found board: personal, never cached.
const moodle = require("../moodle");
const hemis = require("../hemis");
const { sendDocument, sendMessage } = require("../telegram");
const { request } = require("../http");
const { MOODLE_HOST } = require("../config");
const { identify, isAdminRequest } = require("../auth");
const { loadDb, updateDb } = require("../db");
const board = require("../lostfound");
const { esc } = require("../html");
const { allow, clientIp } = require("../ratelimit");
const log = require("../log");

const s = (v, max = 200) => String(v || "").trim().slice(0, max);
const MAX_FILE = 18 * 1024 * 1024;

/** Slow down password guessing through our server. */
const loginAllowed = (req, login) => allow(`login:${clientIp(req)}`, 10, 5 * 60000) && allow(`login:${login.toLowerCase()}`, 8, 5 * 60000);

async function moodleLogin({ req, res, body }) {
  const login = s(body.login);
  let token = s(body.token);
  if (!token) {
    if (!login || !body.password) return res.status(200).json({ ok: false, error: "bad_login" });
    if (!loginAllowed(req, login)) return res.status(200).json({ ok: false, error: "too_many_attempts" });
    const r = await moodle.login(login, String(body.password));
    if (!r.ok) return res.status(200).json(r);
    token = r.token;
  }
  const acc = await moodle.fetchAccount(token);
  if (!acc.ok) return res.status(200).json({ ok: false, error: acc.error === "unreachable" ? "unreachable" : "need_login" });
  const { info } = acc;
  return res.status(200).json({
    ok: true,
    token,
    me: { userid: info.userid, fullname: info.fullname || login, username: info.username || login, site: info.sitename || "Moodle UWED" },
    deadlines: acc.deadlines || [],
    courses: acc.courses || [],
    grades: acc.grades,
    partial: !acc.deadlines || !acc.courses,
  });
}

async function moodleContents({ res, body }) {
  const token = s(body.token);
  const courseid = Number(body.courseid) || 0;
  if (!token || !courseid) return res.status(200).json({ ok: false, error: "missing_params" });
  const raw = await moodle.callWs(token, "core_course_get_contents", { courseid: String(courseid) });
  if (!Array.isArray(raw)) return res.status(200).json({ ok: false, error: "unavailable", sections: [] });
  const list = (v) => (Array.isArray(v) ? v : []);
  const withToken = (url) => (url ? `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}` : "");
  const sections = raw
    .map((sec) => ({
      id: sec.id,
      name: sec.name || "Раздел",
      modules: list(sec.modules).filter((m) => m && m.name).map((m) => ({
        id: m.id, name: m.name, modname: m.modname || "resource", url: m.url || "",
        files: list(m.contents).slice(0, 4).map((f) => ({ filename: f.filename || "file", fileurl: withToken(f.fileurl) })),
      })),
    }))
    .filter((sec) => sec.modules.length);
  return res.status(200).json({ ok: true, courseid, sections });
}

/** Deliver a course file into the user's own chat with the bot. */
async function moodleSendFile({ req, res, body }) {
  const { verified, user } = identify(req);
  if (!verified) return res.status(200).json({ ok: false, error: "telegram_user_required", has_chat: false });
  let url;
  try {
    url = new URL(String(body.fileurl || "").replace(/^http:/i, "https:"));
  } catch (_) {
    url = null;
  }
  if (!url || url.protocol !== "https:" || url.hostname !== MOODLE_HOST || url.port) return res.status(200).json({ ok: false, error: "invalid_params", has_chat: true });
  if (!allow(`file:${user.id}`, 10, 60000)) return res.status(200).json({ ok: false, error: "too_many_requests" });

  const filename = s(body.filename || "material.pdf", 100).replace(/[^\w.\- ()\u0400-\u04FF]/g, "_");
  const title = s(body.title || filename, 180);
  const course = s(body.course || "Moodle", 120);
  try {
    const dl = await request(url, { headers: { "User-Agent": "MoodleMobile 4.4.0" }, timeoutMs: 15000, maxBytes: MAX_FILE });
    const type = String(dl.headers["content-type"] || "").toLowerCase();
    if (dl.status === 200 && dl.body.length && !type.includes("text/html")) {
      const r = await sendDocument(user.id, filename, dl.body, { caption: `📄 ${title}\n📚 ${course}` });
      if (r.ok) return res.status(200).json({ ok: true, mode: "document" });
    }
  } catch (e) {
    log.warn("moodle.file_failed", { error: e }); // too large or slow: send a link instead
  }
  const L = { ru: ["Нажмите кнопку, чтобы скачать файл из Moodle:", "⬇️ Скачать"], uz: ["Faylni Moodle'dan yuklab oliş uçun tugmani bosing:", "⬇️ Yuklaş"], en: ["Tap the button to download the file from Moodle:", "⬇️ Download"] };
  const t = L[body.lang] || L.ru;
  const r = await sendMessage(user.id, `📄 <b>${esc(title)}</b>\n📚 <i>${esc(course)}</i>\n\n${t[0]}`, {
    reply_markup: { inline_keyboard: [[{ text: `${t[1]} ${filename.slice(0, 32)}`, url: url.href }]] },
  });
  return res.status(200).json({ ok: r.ok, mode: "link" });
}

async function hemisLogin({ req, res, body }) {
  const login = s(body.login);
  if (!login || !body.password) return res.status(200).json({ ok: false, error: "bad_login" });
  if (!loginAllowed(req, login)) return res.status(200).json({ ok: false, error: "too_many_attempts" });
  const r = await hemis.login(login, String(body.password));
  if (!r.ok) return res.status(200).json(r);
  return res.status(200).json(await hemis.fetchCabinet(r.token, { login, semester: s(body.semester) }));
}

async function hemisRefresh({ res, body }) {
  const token = s(body.token, 2000);
  if (!token) return res.status(200).json({ ok: false, error: "expired" });
  return res.status(200).json(await hemis.fetchCabinet(token, { semester: s(body.semester) }));
}

async function hemisSemester({ res, body }) {
  const token = s(body.token, 2000);
  const semester = s(body.semester);
  if (!token || !semester) return res.status(200).json({ ok: false, error: "missing_params" });
  const subjects = await hemis.getSubjects(token, semester);
  if (!subjects.length) return res.status(200).json({ ok: false, error: "empty_or_expired", subjects: [] });
  return res.status(200).json({ ok: true, semester, subjects });
}

async function lostFound({ req, res, body }) {
  const { verified, user } = identify(req);
  const viewer = verified || String(user.id) !== "web_anon" ? String(user.id) : "";
  if (req.method !== "POST") return res.status(200).json({ ok: true, items: board.listPosts(await loadDb(), viewer) });

  if (!viewer) return res.status(200).json({ ok: false, error: "identity_required", items: board.listPosts(await loadDb()) });
  if (!allow(`lf:${viewer}:${clientIp(req)}`, 5, 10 * 60000)) return res.status(429).json({ ok: false, error: "too_many_requests" });
  const { db, result, ok } = await updateDb((d) => {
    if (d.users[viewer] && d.users[viewer].blocked) return { error: "blocked" };
    if (body.resolve) return board.resolvePost(d, viewer, s(body.resolve, 60), isAdminRequest(req)) ? {} : { error: "not_found" };
    return board.addPost(d, viewer, body);
  });
  return res.status(200).json({ ok: ok && !result.error, ...(result.error ? { error: result.error } : {}), items: board.listPosts(db, viewer) });
}

module.exports = {
  moodle_login: moodleLogin,
  moodle_data: moodleLogin,
  moodle_course_contents: moodleContents,
  moodle_send_file: moodleSendFile,
  hemis_login: hemisLogin,
  hemis_refresh: hemisRefresh,
  hemis_semester: hemisSemester,
  lostfound: lostFound,
};
