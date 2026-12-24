"use strict";
// Client for the student portal (HEMIS, student.uwed.uz). Nothing is stored:
// credentials and tokens only pass through to the portal and back to the user.
const { request } = require("./http");
const { HEMIS_HOST } = require("./config");
const { unixToTashkentDate } = require("./time");
const log = require("./log");

let http = request;

async function call(path, { method = "GET", payload = null, token = "", timeoutMs = 10000 } = {}) {
  try {
    const res = await http(`https://${HEMIS_HOST}/rest/v1${path}`, {
      method,
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0",
        ...(payload ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: payload ? JSON.stringify(payload) : null,
      timeoutMs,
    });
    let json = null;
    try {
      json = res.json();
    } catch (_) {
      // HTML error page: the status code is all we need
    }
    return { status: res.status, data: json && json.data };
  } catch (e) {
    log.warn("hemis.unavailable", { path, error: e });
    return { status: 0, data: null };
  }
}

const arr = (v) => (Array.isArray(v) ? v : []);
const nameOf = (v) => (v && typeof v === "object" ? v.name : v) || "";
const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

/** Dates arrive as Unix seconds of local midnight, or as strings. */
function toDate(v) {
  if (typeof v === "number" || /^\d{9,}$/.test(String(v || ""))) return unixToTashkentDate(v);
  return /^\d{4}-\d{2}-\d{2}/.test(String(v || "")) ? String(v).slice(0, 10) : "";
}

function mapSubject(s) {
  const os = s.overallScore || {};
  const raw = num(os.grade) ?? num(os.percent) ?? num(s.overall_score) ?? 0;
  const max = num(os.max_ball) || 100;
  const cs = s.curriculumSubject || {};
  return {
    name: nameOf(cs.subject) || s.name || "Subject",
    code: (cs.subject && cs.subject.code) || "",
    credit: Number(cs.credit || s.credit || 4),
    // HEMIS sends 0 for a subject that has no grade yet; it must not count as a failed one.
    score: Math.max(0, Math.min(100, Math.round((raw / max) * 100))) || "",
    raw_score: raw,
    max_ball: max,
  };
}

function mapAttendance(list) {
  let excused = 0;
  let unexcused = 0;
  const records = arr(list).map((a) => {
    let on = num(a.absent_on) || 0; // with a valid reason
    let off = num(a.absent_off) || 0; // without
    if (!on && !off) {
      const h = num(a.hours) || 2;
      if (a.explicable) on = h;
      else off = h;
    }
    excused += on;
    unexcused += off;
    return {
      subject: nameOf(a.subject) || a.subject_name || "",
      date: toDate(a.lesson_date),
      time: (a.lessonPair && a.lessonPair.start_time) || "",
      pair: nameOf(a.lessonPair),
      hours: on + off,
      excused: off === 0,
      type: nameOf(a.trainingType),
      teacher: nameOf(a.employee),
    };
  });
  return { total_hours: excused + unexcused, excused_hours: excused, unexcused_hours: unexcused, records_count: records.length, records: records.slice(0, 80) };
}

const mapExam = (ex) => ({
  subject: nameOf(ex.subject) || ex.name || "Экзамен",
  type: nameOf(ex.examType) || ex.exam_type || "",
  date: toDate(ex.examDate) || toDate(ex.date),
  time: (ex.lessonPair && ex.lessonPair.start_time) || ex.time || "",
  room: nameOf(ex.auditorium) || ex.room || "",
  teacher: nameOf(ex.employee),
});

function mapContract(c) {
  if (!c || !(c.summa || c.contract_sum || c.paid_credit_amount != null)) return null;
  return {
    total: Number(c.summa || c.contract_sum || 0),
    paid: Number(c.paid_credit_amount || c.paid_sum || 0),
    debt: Number(c.debt || c.debt_sum || 0),
    edu_year: nameOf(c.edu_year),
    pdf_url: c.pdfLink || c.pdf_url || "",
  };
}

const mapDocument = (d) => ({ name: d.name || nameOf(d.type) || "Документ", type: nameOf(d.type), number: d.number || "", date: toDate(d.date), file: d.file || d.url || "" });

const mapPerformance = (p) => ({
  subject: nameOf(p.subject) || p.name || "",
  exam_type: nameOf(p.examType),
  grade: num(p.grade),
  max_ball: num(p.max_ball) ?? 100,
  date: toDate(p.examDate),
});

const mapSemester = (s) => ({
  code: String(s.code || s.id || ""),
  name: s.name || `Semestr ${s.code || s.id || ""}`,
  year: nameOf(s.education_year) || nameOf(s.educationYear),
  current: Boolean(s.current),
});

const getSubjects = async (token, semester) =>
  arr((await call(`/education/subject-list${semester ? `?semester=${encodeURIComponent(semester)}` : ""}`, { token })).data).map(mapSubject);

async function login(username, password) {
  const r = await call("/auth/login", { method: "POST", payload: { login: username, password } });
  if (r.data && r.data.token) return { ok: true, token: r.data.token };
  return { ok: false, error: [400, 401, 403, 422].includes(r.status) ? "bad_login" : "unreachable" };
}

/** The whole student cabinet in one response. */
async function fetchCabinet(token, { semester = "", login: username = "" } = {}) {
  const paths = ["/account/me", "/education/semesters", "/education/gpa-list", "/education/attendance", "/education/exam-table", "/student/contract", "/student/document", "/education/performance"];
  const [me, sems, gpas, att, exams, contract, docs, perf] = await Promise.all(paths.map((p) => call(p, { token })));
  if ([401, 403].includes(me.status)) return { ok: false, error: "expired" };
  if (!me.data) return { ok: false, error: "unreachable" };

  const all = arr(sems.data);
  const cur = (semester && all.find((s) => String(s.code || s.id || "") === semester)) || all.find((s) => s.current) || all[all.length - 1] || {};
  const semCode = String(cur.code || cur.id || "");
  const year = nameOf(cur.education_year) || nameOf(cur.educationYear) || (cur.education_year && cur.education_year.code) || "";
  const gpaList = arr(gpas.data).map((g) => ({
    year: nameOf(g.educationYear) || g.education_year || "", level: nameOf(g.level),
    gpa: num(g.gpa), credits: num(g.credit_sum), subjects: num(g.subjects),
  }));
  const m = me.data;
  const latest = gpaList.length ? gpaList[gpaList.length - 1].gpa : null;
  return {
    ok: true,
    token,
    me: {
      full_name: m.full_name || m.short_name || username,
      student_id: m.student_id_number || username,
      group: nameOf(m.group), faculty: nameOf(m.faculty), level: nameOf(m.level), specialty: nameOf(m.specialty),
      payment_form: nameOf(m.paymentForm), education_form: nameOf(m.educationForm), education_type: nameOf(m.educationType),
      avg_gpa: m.avg_gpa || null, phone: m.phone || "", email: m.email || "", photo: m.image || "",
    },
    gpa: latest ?? num(m.avg_gpa),
    gpa_list: gpaList,
    attendance: mapAttendance(att.data),
    exams: arr(exams.data).slice(0, 20).map(mapExam),
    contract: mapContract(contract.data),
    documents: arr(docs.data).slice(0, 20).map(mapDocument),
    performance: arr(perf.data).slice(0, 30).map(mapPerformance),
    semester: semCode,
    semester_name: cur.name || (year ? `${semCode}-semestr (${year})` : semCode),
    education_year: year,
    semesters: all.map(mapSemester),
    subjects: await getSubjects(token, semCode),
  };
}

module.exports = { login, fetchCabinet, getSubjects, mapSubject, mapAttendance, mapExam, mapDocument, toDate, _setHttp: (fn) => { http = fn || request; } };
