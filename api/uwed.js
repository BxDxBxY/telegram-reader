function cyrToLat(str) {
  if (!str) return "";
  const map = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z",
    и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
    с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh",
    ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
    ў: "o'", ғ: "g'", ҳ: "h", қ: "q",
  };
  return String(str).toLowerCase().split("").map((c) => map[c] || c).join("");
}

const https = require("https");
const http = require("http");
const { loadSnapshotFromDb, loadDb } = require("./_telemetry");

const UWED_HOST = "manage.uwed.uz";
// Shared secret the campus relay (uwed_campus_server.py on a PC/kiosk inside the
// university network) must send back, when set, so a stranger who finds the
// tunnel URL can't use Vercel as a free proxy into campus_relay_url's target.
const RELAY_SHARED_SECRET = process.env.UWED_RELAY_SECRET || "";

// Forward a request to the campus relay (a PC on the university network, tunnelled
// out via e.g. cloudflared) instead of hitting manage.uwed.uz directly. Used only as
// a fallback when the direct request from Vercel's own IP fails/times out: when no
// relay is registered this returns null immediately with zero extra network calls.
async function tryRelay(cleanPathArg, query, lang) {
  let relayUrl;
  try {
    const db = await loadDb();
    relayUrl = String(db.campus_relay_url || "").trim();
  } catch (_) {
    return null;
  }
  if (!relayUrl) return null;

  const cleanPath = cleanPathArg.startsWith("/") ? cleanPathArg : "/" + cleanPathArg;
  const cleanLang = ["uz", "ru", "en"].includes(String(lang || "").toLowerCase())
    ? String(lang).toLowerCase()
    : "uz";
  const qs = new URLSearchParams({ ...query, locale: cleanLang }).toString();

  let target;
  try {
    target = new URL(cleanPath + (qs ? "?" + qs : ""), relayUrl);
  } catch (_) {
    return null;
  }
  const mod = target.protocol === "http:" ? http : https;

  return new Promise((resolve) => {
    const req = mod.request(
      {
        hostname: target.hostname,
        port: target.port || (target.protocol === "http:" ? 80 : 443),
        path: target.pathname + target.search,
        method: "GET",
        headers: RELAY_SHARED_SECRET ? { "X-Relay-Secret": RELAY_SHARED_SECRET } : {},
        timeout: 7000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => {
          if (res.statusCode >= 400) return resolve(null);
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
            resolve(parsed && parsed.success !== false ? parsed : null);
          } catch (_) {
            resolve(null);
          }
        });
      }
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.end();
  });
}

const DEFAULT_SLOTS = {
  1: { start: "08:30", end: "09:40" },
  2: { start: "09:55", end: "11:05" },
  3: { start: "11:20", end: "12:30" },
  4: { start: "12:45", end: "13:55" },
  5: { start: "14:30", end: "15:40" },
  6: { start: "15:55", end: "17:05" },
  7: { start: "17:20", end: "18:30" },
  8: { start: "18:45", end: "19:55" },
};

// High-concurrency in-memory cache + singleflight deduplication for 2,000-8,000 concurrent users
const RESPONSE_CACHE = new Map();
const INFLIGHT_MAP = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes fresh, 24h stale fallback

// Live index of special sessions (exams / consultations / events / clubs) for a
// given week. The UWED STUDENT/GROUP/TEACHER timetable feed OMITS these - they
// exist ONLY in the per-room feed - and the periodic campus snapshot stores the
// recurring base class for the slot, not the week's exam override. So we scan the
// live per-room feeds directly and cache the result per week+lang (module scope,
// shared across warm invocations) so only the first request per week pays for it.
const SPECIALS_INDEX = new Map(); // key: `${week}:${lang}` -> { ts, items }
const SPECIALS_INFLIGHT = new Map();
const SPECIALS_TTL_MS = 10 * 60 * 1000; // refresh at most every 10 min
const SPECIAL_ST = (st) => {
  st = String(st || "").toUpperCase();
  return st && st !== "ACADEMIC" && st !== "TRIMESTER" && st !== "LESSON";
};

function uwedRawGet(pathWithDoubleSlash, query = {}, lang = "uz", host = UWED_HOST, doubleSlash = true) {
  return new Promise((resolve, reject) => {
    const cleanLang = ["uz", "ru", "en"].includes(String(lang || "").toLowerCase())
      ? String(lang).toLowerCase()
      : "uz";
    const qs = new URLSearchParams({ ...query, locale: cleanLang }).toString();
    const cleanPath = pathWithDoubleSlash.startsWith("/")
      ? pathWithDoubleSlash
      : "/" + pathWithDoubleSlash;
    const prefix = doubleSlash ? "/api/" : "/api";
    const fullPath = `${prefix}${cleanPath}${qs ? "?" + qs : ""}`;

    const req = https.request(
      {
        hostname: host,
        port: 443,
        path: fullPath,
        method: "GET",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept: "application/json, text/plain, */*",
          "Accept-Language": cleanLang,
          "x-locale": cleanLang,
          locale: cleanLang,
          Referer: `https://${host}/`,
        },
        timeout: 9500,
      },
      (res) => {
        const chunks = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf-8").trim();
          if (res.statusCode >= 400) {
            return reject(new Error(`UWED HTTP ${res.statusCode}: ${raw.slice(0, 100)}`));
          }
          if (!raw) {
            return resolve({ success: true, data: [] });
          }
          try {
            resolve(JSON.parse(raw));
          } catch (_) {
            reject(new Error("Invalid JSON from UWED"));
          }
        });
      }
    );
    req.on("error", (e) => reject(e));
    req.on("timeout", () => {
      req.destroy();
      reject(new Error(`Timeout connecting to ${host}`));
    });
    req.end();
  });
}

async function uwedGet(pathWithDoubleSlash, query = {}, lang = "uz", host = UWED_HOST, doubleSlash = true) {
  const cacheKey = `${host}:${doubleSlash}:${lang}:${pathWithDoubleSlash}:${JSON.stringify(query)}`;
  const now = Date.now();
  const cached = RESPONSE_CACHE.get(cacheKey);
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  if (INFLIGHT_MAP.has(cacheKey)) {
    return INFLIGHT_MAP.get(cacheKey);
  }

  const p = (async () => {
    try {
      const data = await uwedRawGet(pathWithDoubleSlash, query, lang, host, doubleSlash);
      if (data && data.success !== false && !data.error) {
        if (RESPONSE_CACHE.size > 600) {
          const oldestKey = RESPONSE_CACHE.keys().next().value;
          RESPONSE_CACHE.delete(oldestKey);
        }
        RESPONSE_CACHE.set(cacheKey, { ts: Date.now(), data });
        return data;
      }
      throw new Error((data && data.error) || "UWED response unsuccessful");
    } catch (err) {
      // Stale-if-error auto-recovery: if manage.uwed.uz is down or overloaded, serve stale cache
      if (cached && cached.data && cached.data.success !== false) {
        return cached.data;
      }
      // Live campus relay: a PC/kiosk inside the university network (uwed_campus_server.py)
      // tunnelled out can still reach manage.uwed.uz directly even when Vercel's own IP can't.
      // This is genuinely live data, so try it before falling back to the static snapshot.
      const relayData = await tryRelay(pathWithDoubleSlash, query, lang);
      if (relayData) {
        if (RESPONSE_CACHE.size > 600) {
          const oldestKey = RESPONSE_CACHE.keys().next().value;
          RESPONSE_CACHE.delete(oldestKey);
        }
        RESPONSE_CACHE.set(cacheKey, { ts: Date.now(), data: relayData });
        return relayData;
      }
      // Autonomous snapshot fallback if upstream university API restricts or blocks external IP
      const snap = await loadSnapshotFromDb();
      if (pathWithDoubleSlash.includes("/slots")) {
        return { success: true, data: snap.slots || [], fallback: true };
      }
      if (pathWithDoubleSlash.includes("/search/teachers")) {
        const q = String(query.search || "").toLowerCase().trim();
        const qLat = cyrToLat(q);
        const matches = (snap.teachers || []).filter((t) => {
          const fn = (t.full_name || "").toLowerCase();
          return fn.includes(q) || (qLat && fn.includes(qLat));
        });
        return { success: true, data: matches.slice(0, 25), fallback: true };
      }
      if (pathWithDoubleSlash.includes("/search/rooms")) {
        const q = String(query.search || "").toLowerCase().trim();
        const qClean = q.replace(/[-\s]/g, "");
        const matches = (snap.rooms || []).filter((r) => {
          const name = (r.name || r.room_name || "").toLowerCase();
          const num = (r.number || r.room_number || "").toLowerCase();
          const bld = (r.building || "").toLowerCase();
          const nameClean = name.replace(/[-\s]/g, "");
          return (
            name.includes(q) ||
            num.includes(q) ||
            bld === q ||
            (qClean && nameClean.includes(qClean))
          );
        }).map((r) => ({
          ...r,
          name: r.name || r.room_name || "",
          room_name: r.name || r.room_name || "",
          number: r.number || r.room_number || "",
          room_number: r.number || r.room_number || "",
          type: r.type || r.room_type || "PRACTICE",
          room_type: r.type || r.room_type || "PRACTICE",
        }));
        return { success: true, data: matches, fallback: true };
      }
            if (
        pathWithDoubleSlash.includes("/student/search") ||
        pathWithDoubleSlash.includes("/for-timetable")
      ) {
        const q = String(query.search || "").toLowerCase().trim();
        const qLat = cyrToLat(q);
        const matches = [];
        const seen = new Set();

        if (Array.isArray(snap.students)) {
          for (const s of snap.students) {
            const fn = (s.full_name || "").toLowerCase();
            const grp = (s.group || s.group_name || "").toLowerCase();
            if (fn.includes(q) || (qLat && fn.includes(qLat)) || (grp && grp.includes(q))) {
              matches.push(s);
              if (matches.length >= 25) break;
            }
          }
        }

        if (snap.events) {
          for (const elist of Object.values(snap.events)) {
            for (const ev of elist) {
              if (ev.g) {
                const parts = String(ev.g).match(/[A-Za-z0-9\-]+/g) || [];
                for (const part of parts) {
                  const pClean = part.trim();
                  if (pClean.length >= 2 && pClean.toLowerCase().includes(q)) {
                    const pKey = pClean.toLowerCase();
                    if (!seen.has(pKey)) {
                      seen.add(pKey);
                      matches.push({
                        id: `grp:${pClean}`,
                        full_name: `Guruh ${pClean} (Группа ${pClean})`,
                        group: pClean,
                        is_group: true,
                      });
                    }
                  }
                }
              }
            }
          }
        }
        return { success: true, data: matches.slice(0, 25), fallback: true };
      }
      if (pathWithDoubleSlash.includes("/events")) {
        const rid = query.request_id || query.id;
        const qType = String(query.type || "ROOM").toUpperCase();

        if (qType === "ROOM") {
          const evs = (snap.events && snap.events[rid]) || [];
          const normalized = evs.map((e, idx) => ({
            id: `snap_${rid}_${idx}`,
            week_day: e.d,
            slot_id: e.s,
            title: e.t,
            instructor: e.i,
            room_number: e.r,
            groups: e.g,
            type: e.ty || "PRACTICE",
            study_type: e.st || "ACADEMIC",
            lesson_name: e.ln || "",
            lesson_format: e.lf || "",
          }));
          return { success: true, data: normalized, fallback: true };
        }

        if (qType === "TEACHER") {
          const t = (snap.teachers || []).find((x) => x.id === rid);
          const tName = t ? (t.full_name || "").toLowerCase() : "";
          const matches = [];
          if (tName && snap.events) {
            for (const elist of Object.values(snap.events)) {
              for (const e of elist) {
                if (e.i && e.i.toLowerCase().includes(tName)) {
                  matches.push({
                    week_day: e.d,
                    slot_id: e.s,
                    title: e.t,
                    instructor: e.i,
                    room_number: e.r,
                    groups: e.g,
                    type: e.ty || "PRACTICE",
                    study_type: e.st || "ACADEMIC",
                    lesson_name: e.ln || "",
                    lesson_format: e.lf || "",
                  });
                }
              }
            }
          }
          return { success: true, data: matches, fallback: true };
        }

                // Student / Group fallback
        const matches = [];
        let targetGroup = "";

        if (rid.startsWith("grp:") || rid.startsWith("grp_")) {
          targetGroup = rid.replace(/^grp[:_]/, "").toLowerCase();
        } else if (Array.isArray(snap.students)) {
          const st = snap.students.find((s) => s.id === rid || s.student_id === rid);
          if (st) {
            targetGroup = (st.group || st.group_name || "").toLowerCase();
          }
        }

        if (!targetGroup) {
          targetGroup = rid.toLowerCase();
        }

        if (snap.events && targetGroup) {
          for (const elist of Object.values(snap.events)) {
            for (const e of elist) {
              if (e.g) {
                const gLower = e.g.toLowerCase();
                if (gLower.includes(targetGroup) || targetGroup.includes(gLower)) {
                  matches.push({
                    week_day: e.d,
                    slot_id: e.s,
                    title: e.t,
                    instructor: e.i,
                    room_number: e.r,
                    groups: e.g,
                    type: e.ty || "PRACTICE",
                    study_type: e.st || "ACADEMIC",
                    lesson_name: e.ln || "",
                    lesson_format: e.lf || "",
                  });
                }
              }
            }
          }
        }
        return { success: true, data: matches, fallback: true };
      }
      return { success: true, data: [], fallback: true, warning: String(err.message || err) };
    } finally {
      INFLIGHT_MAP.delete(cacheKey);
    }
  })();

  INFLIGHT_MAP.set(cacheKey, p);
  return p;
}

function getMondayOfDate(dateStr = null) {
  let dt;
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    dt = new Date(`${dateStr}T12:00:00Z`);
  } else {
    dt = new Date(Date.now() + 5 * 3600 * 1000);
  }
  if (isNaN(dt.getTime())) {
    dt = new Date(Date.now() + 5 * 3600 * 1000);
  }
  const day = dt.getUTCDay(); // 0=Sun, 1=Mon...
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().split("T")[0];
}

function escapeIcs(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function buildIcsDateTime(mondayStr, weekDay, hmStr) {
  const [y, m, d] = mondayStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + (Number(weekDay) - 1)));
  const yyyy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  const [hh, min] = String(hmStr || "09:00").split(":");
  return `${yyyy}${mm}${dd}T${String(hh || "09").padStart(2, "0")}${String(min || "00").padStart(2, "0")}00`;
}

// Build (and cache per week+lang) a flat index of all SPECIAL sessions
// (exams / midterms / finals / consultations / events / clubs) for the week by
// scanning the live per-room feeds directly from manage.uwed.uz. These sessions
// never appear in the STUDENT/GROUP/TEACHER feed and the periodic snapshot stores
// the recurring base class instead, so a live room scan is the only reliable
// source. Each per-room request is itself cached (RESPONSE_CACHE), so once the
// room grid has loaded this is mostly cache hits.
async function buildSpecialsIndex(startTime, lang) {
  const key = `${startTime}:${lang}`;
  const hit = SPECIALS_INDEX.get(key);
  if (hit && Date.now() - hit.ts < SPECIALS_TTL_MS) return hit.items;
  if (SPECIALS_INFLIGHT.has(key)) return SPECIALS_INFLIGHT.get(key);

  const p = (async () => {
    const snap = await loadSnapshotFromDb().catch(() => null);
    const rooms = (snap && Array.isArray(snap.rooms) ? snap.rooms : [])
      .map((r) => r && (r.id || r.request_id))
      .filter(Boolean);
    const items = [];
    const BATCH = 24;
    for (let i = 0; i < rooms.length; i += BATCH) {
      const slice = rooms.slice(i, i + BATCH);
      await Promise.all(
        slice.map(async (rid) => {
          try {
            const evRes = await uwedGet(
              "/public/timetable/v1/events/list",
              { request_id: rid, type: "ROOM", start_time: startTime },
              lang
            );
            const list = Array.isArray(evRes.data) ? evRes.data : [];
            for (const e of list) {
              if (!SPECIAL_ST(e.study_type)) continue;
              items.push({
                d: e.week_day,
                s: e.slot_id,
                t: (e.title || e.lesson_name || "").trim(),
                i: (e.instructor || "").trim(),
                tid: (e.teacher_id || "").trim(),
                rid: rid, // room request_id, so the client can overlay onto eventsByRoom
                r: (e.room_number || "").trim(),
                g: (e.groups || "").trim(),
                st: String(e.study_type || "").trim(),
                ty: (e.type || "").trim(),
                ln: (e.lesson_name || "").trim(),
                lf: (e.lesson_format || "").trim(),
              });
            }
          } catch (_) {}
        })
      );
    }
    SPECIALS_INDEX.set(key, { ts: Date.now(), items });
    return items;
  })();

  SPECIALS_INFLIGHT.set(key, p);
  try {
    return await p;
  } finally {
    SPECIALS_INFLIGHT.delete(key);
  }
}

// Collect exams / special sessions for a student, group or teacher and return
// them in the live event shape so they can be merged into the schedule
// EVERYWHERE (mini-app calendar, profile, search, bot).
async function collectSpecialEventsFor(type, id, liveEvents, startTime, lang) {
  const T = String(type || "").toUpperCase();
  const snap = await loadSnapshotFromDb().catch(() => null);
  const groups = new Set();
  let teacherKey = "";
  let teacherId = "";

  if (T === "TEACHER") {
    teacherId = String(id || "").trim();
    const t = snap && (snap.teachers || []).find((x) => x.id === id);
    teacherKey = String((t && t.full_name) || "").toLowerCase().split(" ")[0];
    if (!teacherKey) {
      for (const e of liveEvents || []) {
        if (e.instructor) { teacherKey = String(e.instructor).toLowerCase().split(" ")[0]; break; }
      }
    }
  } else if (String(id).startsWith("grp:") || String(id).startsWith("grp_")) {
    // Explicit group view: match ONLY this group, so a parallel exam of the same
    // course for a co-scheduled sibling group doesn't leak in.
    groups.add(String(id).replace(/^grp[:_]/, "").toLowerCase());
  } else {
    for (const e of liveEvents || []) {
      if (e.groups) String(e.groups).split(/[",]+/).forEach((g) => { g = g.trim().toLowerCase(); if (g) groups.add(g); });
    }
    const stu = snap && (snap.students || []).find((s) => s.id === id || s.student_id === id);
    if (stu) { const g = String(stu.group || stu.group_name || "").trim().toLowerCase(); if (g) groups.add(g); }
  }
  if (T !== "TEACHER" && groups.size === 0) return [];
  if (T === "TEACHER" && !teacherKey && !teacherId) return [];

  const index = await buildSpecialsIndex(startTime, lang).catch(() => []);
  const out = [];
  const seen = new Set();
  for (const e of index) {
    let match = false;
    if (T === "TEACHER") {
      match =
        (teacherId && e.tid && String(e.tid) === teacherId) ||
        (teacherKey && e.i && String(e.i).toLowerCase().includes(teacherKey));
    } else if (e.g) {
      const gl = String(e.g).toLowerCase();
      for (const g of groups) { if (g && gl.includes(g)) { match = true; break; } }
    }
    if (!match) continue;
    const k = `${e.d}_${e.s}_${e.r}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      week_day: e.d, slot_id: e.s, title: e.t, instructor: e.i,
      teacher_id: e.tid, room_number: e.r, groups: e.g,
      study_type: e.st, type: e.ty, lesson_name: e.ln, lesson_format: e.lf,
    });
  }
  return out;
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-UWED-Client, X-Tg-Init-Data");
  // Edge CDN caching: serves thousands of concurrent requests in <10ms at the Vercel Edge
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=3600");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  // Anti-Scraping & Anti-Copy Guard: Block external bots/scripts (python-urllib, curl, wget, etc.)
  const ua = String(req.headers["user-agent"] || "").toLowerCase();
  if (
    /python|urllib|curl|wget|scrapy|httpx|aiohttp|postman|insomnia/i.test(ua) &&
    req.headers["x-uwed-client"] !== "uwed-helpdesk-v3"
  ) {
    return res.status(403).json({
      success: false,
      error: "Protected UWED Helpdesk API. Automated scraping is prohibited.",
    });
  }

  const action = req.query.action || "slots";
  const lang = ["uz", "ru", "en"].includes(String(req.query.lang || "").toLowerCase())
    ? String(req.query.lang).toLowerCase()
    : "uz";
  const startTime = getMondayOfDate(req.query.date || req.query.start_time || null);

  try {
    if (action === "system_fix" || action === "system_status") {
      RESPONSE_CACHE.clear();
      INFLIGHT_MAP.clear();
      const freshSnap = await loadSnapshotFromDb(true);
      return res.status(200).json({
        success: true,
        fixed: true,
        mode: "autonomous_snapshot",
        rooms_count: (freshSnap.rooms || []).length,
        teachers_count: (freshSnap.teachers || []).length,
        events_count: Object.keys(freshSnap.events || {}).length,
        slots_count: (freshSnap.slots || []).length,
        updated_at: freshSnap.updated_at,
        source: freshSnap.source || "snapshot",
        message: "System cache cleared, snapshot refreshed, autonomous mode active.",
      });
    }

    if (action === "snapshot") {
      // Fresh base data from the campus sync so the Mini App uses current data.
      // ?light=1 returns rooms/slots/teachers WITHOUT the (large) events map, so
      // the room grid loads fast and reliably even on slow networks; events are
      // fetched separately with ?only=events.
      const snap = await loadSnapshotFromDb();
      const only = String(req.query.only || "");
      const light = req.query.light === "1" || req.query.light === "true";
      if (only === "events") {
        return res.status(200).json({
          success: true,
          updated_at: snap.updated_at || null,
          events: snap.events && typeof snap.events === "object" ? snap.events : {},
        });
      }
      return res.status(200).json({
        success: true,
        updated_at: snap.updated_at || null,
        slots: Array.isArray(snap.slots) ? snap.slots : [],
        rooms: Array.isArray(snap.rooms) ? snap.rooms : [],
        teachers: Array.isArray(snap.teachers) ? snap.teachers : [],
        events: light ? {} : (snap.events && typeof snap.events === "object" ? snap.events : {}),
      });
    }

    if (action === "specials") {
      // Flat list of this week's exams / special sessions across all rooms, so
      // the Mini App can overlay them onto the room grid: a room that is free in
      // the base schedule but holds an exam this week must NOT count as free.
      const items = await buildSpecialsIndex(startTime, lang).catch(() => []);
      return res.status(200).json({ success: true, week: startTime, count: items.length, items });
    }

    if (action === "slots") {
      const data = await uwedGet(
        "/public/timetable/v1/slots/by/academic/year",
        { academic_year_id: "null" },
        lang
      );
      return res.status(200).json(data);
    }

    if (action === "faqs") {
      const q = (req.query.q || "").trim();
      const params = q ? { search: q } : {};
      const data = await uwedGet("/faq/public/v1/faqs", params, lang, "my.uwed.uz", false);
      return res.status(200).json(data);
    }

    if (action === "departments") {
      const data = await uwedGet("/v1/departments", {}, lang);
      return res.status(200).json(data);
    }

    function normSearchStr(s) {
      const cyr = {
        а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y",
        к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
        х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
        ў: "o", қ: "q", ғ: "g", ҳ: "h",
      };
      return String(s || "")
        .toLowerCase()
        .replace(/[ʻ’'`‘]/g, "")
        .split("")
        .map((ch) => (cyr[ch] !== undefined ? cyr[ch] : ch))
        .join("")
        .replace(/[^a-z0-9\s]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    }

    function smartPersonMatch(fullName, query) {
      const qNorm = normSearchStr(query);
      if (!qNorm) return true;
      const nNorm = normSearchStr(fullName);
      if (!nNorm) return false;
      if (nNorm.includes(qNorm)) return true;
      const qTokens = qNorm.split(" ").filter(Boolean);
      const nTokens = nNorm.split(" ").filter(Boolean);
      return qTokens.every((qt) =>
        nTokens.some((nt) => {
          if (nt.includes(qt)) return true;
          // Initial match: DB has "a" or "al", user typed "alisher"
          if (nt.length <= 2 && qt.startsWith(nt)) return true;
          // Reverse initial: user typed "a", DB has "alisher"
          if (qt.length === 1 && nt.startsWith(qt)) return true;
          return false;
        })
      );
    }

    if (action === "search_teachers") {
      const q = (req.query.q || "").trim();
      if (q.length < 2) return res.status(200).json({ success: true, data: [] });
      let data = await uwedGet("/public/timetable/v1/search/teachers", { search: q }, lang);
      let list = Array.isArray(data && data.data) ? data.data : [];
      if (!list.length && q.includes(" ")) {
        const words = q.split(/\s+/).filter((w) => w.length >= 2);
        const byId = new Map();
        const responses = await Promise.all(
          words.slice(0, 3).map((w) => uwedGet("/public/timetable/v1/search/teachers", { search: w }, lang).catch(() => ({})))
        );
        for (const r of responses) {
          for (const item of Array.isArray(r && r.data) ? r.data : []) {
            if (item && item.id && smartPersonMatch(item.full_name || "", q)) {
              byId.set(item.id, item);
            }
          }
        }
        list = Array.from(byId.values());
        return res.status(200).json({ success: true, data: list });
      }
      return res.status(200).json(data);
    }

    if (action === "search_students") {
      const q = (req.query.q || "").trim();
      if (q.length < 2) return res.status(200).json({ success: true, data: [] });
      let data = await uwedGet(
        "/public/education/v1/student/search/for-timetable",
        { search: q },
        lang
      );
      let list = Array.isArray(data && data.data) ? data.data : [];
      if (!list.length && q.includes(" ")) {
        const words = q.split(/\s+/).filter((w) => w.length >= 2);
        const byId = new Map();
        const responses = await Promise.all(
          words.slice(0, 2).map((w) =>
            uwedGet("/public/education/v1/student/search/for-timetable", { search: w }, lang).catch(() => ({}))
          )
        );
        for (const r of responses) {
          for (const item of Array.isArray(r && r.data) ? r.data : []) {
            if (item && item.id && smartPersonMatch(item.full_name || "", q)) {
              byId.set(item.id, item);
            }
          }
        }
        list = Array.from(byId.values());
        return res.status(200).json({ success: true, data: list });
      }
      return res.status(200).json(data);
    }

    if (action === "search_rooms") {
      const q = (req.query.q || "").trim();
      if (q.length < 2) return res.status(200).json({ success: true, data: [] });
      const data = await uwedGet("/public/timetable/v1/search/rooms", { search: q }, lang);
      return res.status(200).json(data);
    }

    if (action === "events") {
      const id = (req.query.id || req.query.request_id || "").trim();
      const type = (req.query.type || "ROOM").trim().toUpperCase();
      if (!id) return res.status(400).json({ success: false, error: "Missing id" });
      const data = await uwedGet(
        "/public/timetable/v1/events/list",
        {
          request_id: id,
          type,
          start_time: startTime,
        },
        lang
      );
      // UWED's student/group/teacher timetable feed OMITS exams and other special
      // sessions (MIDTERM/FINAL/CONSULTATION/...) - those appear only in the
      // per-room feed. Merge them in (from a live scan of the room feeds) so
      // exams show up EVERYWHERE the schedule is used (calendar, profile,
      // search, bot). An exam is a week-level override, so if it lands on a slot
      // that also carries a regular class, the exam REPLACES it.
      try {
        if (type !== "ROOM" && data && Array.isArray(data.data)) {
          const extra = await collectSpecialEventsFor(type, id, data.data, startTime, lang);
          if (extra.length) {
            const idxByKey = new Map();
            data.data.forEach((e, i) => idxByKey.set(`${e.week_day}_${e.slot_id}`, i));
            for (const ex of extra) {
              const k = `${ex.week_day}_${ex.slot_id}`;
              if (idxByKey.has(k)) {
                data.data[idxByKey.get(k)] = ex; // exam overrides the regular slot
              } else {
                idxByKey.set(k, data.data.length);
                data.data.push(ex);
              }
            }
          }
        }
      } catch (_) {}
      return res.status(200).json(data);
    }

    if (action === "export_ics") {
      const type = (req.query.type || "STUDENT").trim().toUpperCase();
      const id = (req.query.id || "").trim();
      const title = (req.query.title || "UWED Schedule").trim();
      const period = (req.query.period || "weekly").toLowerCase();

      const lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//UWED Helpdesk//Schedule//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        `X-WR-CALNAME:${escapeIcs(title)}`,
        "X-WR-TIMEZONE:Asia/Tashkent",
        "BEGIN:VTIMEZONE",
        "TZID:Asia/Tashkent",
        "BEGIN:STANDARD",
        "DTSTART:19700101T000000",
        "TZOFFSETFROM:+0500",
        "TZOFFSETTO:+0500",
        "TZNAME:UZT",
        "END:STANDARD",
        "END:VTIMEZONE",
      ];

      if (type === "CAMPUS_EVENT") {
        const evDate = (req.query.date || startTime).replace(/-/g, "");
        const [hh, mm] = (req.query.time || "14:00").split(":");
        const dtStart = `${evDate}T${String(hh || "14").padStart(2, "0")}${String(mm || "00").padStart(2, "0")}00`;
        const endH = String((Number(hh || 14) + 1) % 24).padStart(2, "0");
        const dtEnd = `${evDate}T${endH}${String(mm || "30").padStart(2, "0")}00`;
        lines.push(
          "BEGIN:VEVENT",
          `UID:uwed-event-${Date.now()}@uwed.uz`,
          `DTSTAMP:${dtStart}Z`,
          `DTSTART;TZID=Asia/Tashkent:${dtStart}`,
          `DTEND;TZID=Asia/Tashkent:${dtEnd}`,
          `SUMMARY:${escapeIcs(title)}`,
          `LOCATION:${escapeIcs(req.query.location || "UWED Campus")}`,
          `DESCRIPTION:${escapeIcs(req.query.desc || "UWED Campus Event")}`,
          "END:VEVENT"
        );
      } else if (id) {
        const evRes = await uwedGet(
          "/public/timetable/v1/events/list",
          {
            request_id: id,
            type,
            start_time: startTime,
          },
          lang
        );
        const list = Array.isArray(evRes.data) ? evRes.data : [];
        const seen = new Set();
        for (const ev of list) {
          const wday = Number(ev.week_day);
          const sid = Number(ev.slot_id);
          if (!wday || !sid) continue;
          const k = `${wday}_${sid}`;
          if (seen.has(k)) continue;
          seen.add(k);

          const slotTimes = DEFAULT_SLOTS[sid] || { start: "09:00", end: "10:20" };
          const dtStart = buildIcsDateTime(startTime, wday, slotTimes.start);
          const dtEnd = buildIcsDateTime(startTime, wday, slotTimes.end);
          const room = ev.room_number || title;
          const summary = `${ev.title || "UWED Class"} (${room})`;
          const desc = [
            ev.instructor ? `Instructor: ${ev.instructor}` : "",
            ev.code ? `Code: ${ev.code}` : "",
            ev.speciality_names ? `Stream: ${ev.speciality_names}` : "",
            ev.lesson_name ? `Topic: ${ev.lesson_name}` : "",
          ]
            .filter(Boolean)
            .join("\n");

          lines.push(
            "BEGIN:VEVENT",
            `UID:uwed-${id}-${wday}-${sid}@uwed.uz`,
            `DTSTAMP:${dtStart}Z`,
            `DTSTART;TZID=Asia/Tashkent:${dtStart}`,
            `DTEND;TZID=Asia/Tashkent:${dtEnd}`,
            period === "monthly" ? "RRULE:FREQ=WEEKLY;COUNT=4" : "RRULE:FREQ=WEEKLY;COUNT=15",
            `SUMMARY:${escapeIcs(summary)}`,
            `LOCATION:${escapeIcs(`UWED Room ${room}`)}`,
            `DESCRIPTION:${escapeIcs(desc)}`,
            "END:VEVENT"
          );
        }
      }

      lines.push("END:VCALENDAR");
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="uwed_schedule.ics"');
      return res.status(200).send(lines.join("\r\n"));
    }

    if (action === "batch_room_events") {
      const idsRaw = (req.query.ids || "").trim();
      const ids = idsRaw
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 30);

      const results = {};
      // Loaded lazily (and only once, shared across rooms) the first time a room's
      // live request comes back empty — most calls succeed live and never need it,
      // so this avoids adding the Gist round-trip (up to ~7s) to every request.
      let batchSnapPromise = null;
      const getBatchSnap = () => {
        if (!batchSnapPromise) {
          batchSnapPromise = loadSnapshotFromDb().catch(() => null);
        }
        return batchSnapPromise;
      };
      await Promise.all(
        ids.map(async (rid) => {
          try {
            const evRes = await uwedGet(
              "/public/timetable/v1/events/list",
              {
                request_id: rid,
                type: "ROOM",
                start_time: startTime,
              },
              lang
            );
            const list = Array.isArray(evRes.data) ? evRes.data : [];
            const byKey = {};
            for (const ev of list) {
              const d = ev.week_day;
              const s = ev.slot_id;
              if (!d || !s) continue;
              const k = `${d}_${s}`;
              if (!byKey[k]) {
                byKey[k] = {
                  d,
                  s,
                  t: (ev.title || "").trim(),
                  i: (ev.instructor || "").trim(),
                  tid: (ev.teacher_id || "").trim(),
                  c: (ev.code || "").trim(),
                  sp: (ev.speciality_names || "").trim(),
                  lt: (ev.type || "").trim(),
                  st: (ev.study_type || "").trim(),
                  ln: (ev.lesson_name || "").trim(),
                  grp: (ev.groups || "").trim(),
                };
              }
            }
            results[rid] = Object.values(byKey);
          } catch (_) {
            results[rid] = null;
          }
          // Last-resort fallback: serve the stored snapshot (compact d/s/t/i/g/r) in batch shape.
          if (!results[rid] || results[rid].length === 0) {
            const batchSnap = await getBatchSnap();
            const snapEvs = batchSnap && batchSnap.events && batchSnap.events[rid];
            if (Array.isArray(snapEvs) && snapEvs.length) {
              const byKey = {};
              for (const e of snapEvs) {
                if (!e || !e.d || !e.s) continue;
                const k = `${e.d}_${e.s}`;
                if (!byKey[k]) {
                  byKey[k] = {
                    d: e.d,
                    s: e.s,
                    t: String(e.t || "").trim(),
                    i: String(e.i || "").trim(),
                    tid: "",
                    c: "",
                    sp: "",
                    lt: String(e.ty || "PRACTICE").trim(),
                    st: String(e.st || "ACADEMIC").trim(),
                    ln: String(e.ln || "").trim(),
                    lf: String(e.lf || "").trim(),
                    grp: String(e.g || "").trim(),
                  };
                }
              }
              results[rid] = Object.values(byKey);
            }
          }
        })
      );
      return res.status(200).json({
        success: true,
        live: true,
        timestamp: new Date().toISOString(),
        events: results,
      });
    }

    // ─── MOODLE INTEGRATION (moodle.uwed.uz Official Mobile WebService API) ───
    if (action === "moodle_login" || action === "moodle_data") {
      res.setHeader("Cache-Control", "no-store");
      let body = {};
      if (req.method === "POST") {
        body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      }
      const login = (body.login || req.query.login || "").trim();
      const password = body.password || req.query.password || "";
      let token = (body.token || req.query.token || "").trim();

      const moodlePost = (pathStr, formObj) =>
        new Promise((resolve, reject) => {
          const postData = new URLSearchParams(formObj).toString();
          const r = https.request(
            {
              hostname: "moodle.uwed.uz",
              port: 443,
              path: pathStr,
              method: "POST",
              headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                "Content-Length": Buffer.byteLength(postData),
                "User-Agent": "MoodleMobile 4.4.0",
              },
              timeout: 10000,
            },
            (resp) => {
              const chunks = [];
              resp.on("data", (c) => chunks.push(c));
              resp.on("end", () => {
                try {
                  resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
                } catch (_) {
                  resolve(null);
                }
              });
            }
          );
          r.on("error", reject);
          r.on("timeout", () => {
            r.destroy();
            reject(new Error("Moodle timeout"));
          });
          r.write(postData);
          r.end();
        });

      if (!token) {
        if (!login || !password) {
          return res.status(200).json({ ok: false, error: "bad_login" });
        }
        const tokRes = await moodlePost("/login/token.php", {
          service: "moodle_mobile_app",
          username: login,
          password: password,
        });
        if (!tokRes || tokRes.errorcode || !tokRes.token) {
          const code =
            tokRes && tokRes.errorcode === "invalidlogin" ? "bad_login" : "unreachable";
          return res.status(200).json({
            ok: false,
            error: code,
            detail: (tokRes && tokRes.error) || "",
          });
        }
        token = tokRes.token;
      }

      const callWs = (wsfunction, extra = {}) =>
        moodlePost("/webservice/rest/server.php", {
          wstoken: token,
          moodlewsrestformat: "json",
          wsfunction,
          ...extra,
        });

      const siteInfo = await callWs("core_webservice_get_site_info");
      if (!siteInfo || siteInfo.exception || !siteInfo.userid) {
        return res.status(200).json({ ok: false, error: "need_login" });
      }

      const userid = siteInfo.userid;
      const nowSec = Math.floor(Date.now() / 1000);
      const [coursesRaw, calRaw] = await Promise.all([
        callWs("core_enrol_get_users_courses", { userid }).catch(() => []),
        callWs("core_calendar_get_action_events_by_timesort", {
          timesortfrom: nowSec - 7 * 86400,
          limitnum: 40,
        }).catch(() => ({ events: [] })),
      ]);

      const coursesList = Array.isArray(coursesRaw) ? coursesRaw : [];
      const courses = coursesList.map((c) => ({
        id: c.id,
        name: c.fullname || c.shortname || `Course #${c.id}`,
        progress: c.progress != null ? Math.round(c.progress) : null,
      }));

      const eventsArr = (calRaw && Array.isArray(calRaw.events) ? calRaw.events : []).map(
        (ev) => ({
          id: ev.id,
          name: ev.name || "Assignment",
          course: (ev.course && ev.course.fullname) || "",
          time: ev.timestart || ev.usermidnight || nowSec,
          url: ev.url || "",
        })
      );
      eventsArr.sort((a, b) => a.time - b.time);

      // Fetch grades for up to 10 active courses in parallel
      const grades = [];
      await Promise.all(
        courses.slice(0, 10).map(async (c) => {
          try {
            const gRes = await callWs("gradereport_user_get_grade_items", {
              courseid: c.id,
              userid,
            });
            const itemsRaw =
              (gRes && gRes.usergrades && gRes.usergrades[0] && gRes.usergrades[0].gradeitems) ||
              [];
            const items = itemsRaw
              .filter((it) => it.itemname || it.itemtype === "course")
              .map((it) => ({
                name: it.itemtype === "course" ? "∑ Итого по курсу" : it.itemname,
                score:
                  it.gradeformatted && it.gradeformatted !== "-"
                    ? String(it.gradeformatted).replace(/<[^>]+>/g, "").trim()
                    : "—",
              }));
            if (items.length) {
              grades.push({ course: c.name, id: c.id, items });
            }
          } catch (_) {}
        })
      );

      return res.status(200).json({
        ok: true,
        token,
        me: {
          userid,
          fullname: siteInfo.fullname || login,
          username: siteInfo.username || login,
          site: siteInfo.sitename || "Moodle UWED",
        },
        deadlines: eventsArr,
        courses,
        grades,
      });
    }

    // ─── MOODLE COURSE MATERIALS / MODULES (core_course_get_contents) ───
    if (action === "moodle_course_contents") {
      res.setHeader("Cache-Control", "no-store");
      let body = {};
      if (req.method === "POST") {
        body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      }
      const token = (body.token || req.query.token || "").trim();
      const courseid = Number(body.courseid || req.query.courseid || 0);
      if (!token || !courseid) {
        return res.status(200).json({ ok: false, error: "missing_params" });
      }
      const postData = new URLSearchParams({
        wstoken: token,
        moodlewsrestformat: "json",
        wsfunction: "core_course_get_contents",
        courseid: String(courseid),
      }).toString();
      const sectionsRaw = await new Promise((resolve) => {
        const r = https.request(
          {
            hostname: "moodle.uwed.uz",
            port: 443,
            path: "/webservice/rest/server.php",
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              "Content-Length": Buffer.byteLength(postData),
              "User-Agent": "MoodleMobile 4.4.0",
            },
            timeout: 10000,
          },
          (resp) => {
            const chunks = [];
            resp.on("data", (c) => chunks.push(c));
            resp.on("end", () => {
              try {
                resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
              } catch (_) {
                resolve(null);
              }
            });
          }
        );
        r.on("error", () => resolve(null));
        r.on("timeout", () => { r.destroy(); resolve(null); });
        r.write(postData);
        r.end();
      });
      if (!Array.isArray(sectionsRaw)) {
        return res.status(200).json({ ok: false, error: "unavailable", sections: [] });
      }
      const sections = sectionsRaw
        .map((sec) => ({
          id: sec.id,
          name: sec.name || "Раздел",
          modules: (Array.isArray(sec.modules) ? sec.modules : [])
            .filter((m) => m && m.name)
            .map((m) => ({
              id: m.id,
              name: m.name,
              modname: m.modname || "resource",
              url: m.url || "",
              files: (Array.isArray(m.contents) ? m.contents : [])
                .slice(0, 4)
                .map((f) => ({
                  filename: f.filename || "file",
                  fileurl: f.fileurl ? `${f.fileurl}${f.fileurl.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}` : "",
                })),
            })),
        }))
        .filter((s) => s.modules.length > 0);
      return res.status(200).json({ ok: true, courseid, sections });
    }

    // ─── SEND MOODLE FILE DIRECTLY TO USER'S TELEGRAM CHAT ───
    if (action === "moodle_send_file") {
      res.setHeader("Cache-Control", "no-store");
      let body = {};
      if (req.method === "POST") {
        body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      }
      const rawUrl = String(body.fileurl || "").trim();
      const fileurl = rawUrl.replace(/^http:\/\/moodle\.uwed\.uz/i, "https://moodle.uwed.uz");
      const filename = String(body.filename || "material.pdf").replace(/[^\w.\- ()\u0400-\u04FF]/g, "_").slice(0, 100);
      const title = String(body.title || filename).slice(0, 180);
      const course = String(body.course || "Moodle").slice(0, 120);
      const chatId = String(body.chat_id || "").trim();
      const botToken =
        process.env.UWED_HELPDESK_TOKEN ||
        process.env.BOT_TOKEN ||
        process.env.TELEGRAM_BOT_TOKEN ||
        "9214404778:AAE45Ty8GF45qKluBfFkuOpQxGiih42nYeE";

      if (!botToken || !/^\d+$/.test(chatId) || !fileurl || !/^https?:\/\/moodle\.uwed\.uz\//i.test(fileurl)) {
        return res.status(200).json({ ok: false, error: "invalid_params", has_token: Boolean(botToken), has_chat: /^\d+$/.test(chatId) });
      }

      const sendLinkFallback = async () => {
        const payload = JSON.stringify({
          chat_id: chatId,
          text: `📄 <b>${title}</b>\n📚 <i>${course}</i>\n\nНажмите кнопку ниже, чтобы скачать файл из Moodle:`,
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [[{ text: `⬇️ Скачать ${filename.slice(0, 32)}`, url: fileurl }]] },
        });
        await new Promise((resolve) => {
          const r = https.request(
            {
              hostname: "api.telegram.org",
              port: 443,
              path: `/bot${botToken}/sendMessage`,
              method: "POST",
              headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
              timeout: 8000,
            },
            (resp) => { resp.resume(); resp.on("end", resolve); }
          );
          r.on("error", resolve);
          r.on("timeout", () => { r.destroy(); resolve(); });
          r.write(payload);
          r.end();
        });
      };

      try {
        const dlRes = await fetch(fileurl, { headers: { "User-Agent": "MoodleMobile 4.4.0" }, redirect: "follow" });
        const ct = (dlRes.headers.get("content-type") || "").toLowerCase();
        const cl = Number(dlRes.headers.get("content-length") || 0);
        if (!dlRes.ok || ct.includes("text/html") || cl > 18 * 1024 * 1024) {
          await sendLinkFallback();
          return res.status(200).json({ ok: true, mode: "link" });
        }
        const arrBuf = await dlRes.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        if (!buf.length || buf.length > 18 * 1024 * 1024) {
          await sendLinkFallback();
          return res.status(200).json({ ok: true, mode: "link" });
        }
        const boundary = "----UWEDMoodleFile" + Date.now().toString(36);
        const caption = `📄 ${title}\n📚 ${course}`;
        const parts = [
          Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${chatId}\r\n`),
          Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\n${caption}\r\n`),
          Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="document"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
          buf,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ];
        const multipartBody = Buffer.concat(parts);
        const tgResp = await new Promise((resolve) => {
          const r = https.request(
            {
              hostname: "api.telegram.org",
              port: 443,
              path: `/bot${botToken}/sendDocument`,
              method: "POST",
              headers: {
                "Content-Type": `multipart/form-data; boundary=${boundary}`,
                "Content-Length": multipartBody.length,
              },
              timeout: 15000,
            },
            (resp) => {
              const ch = [];
              resp.on("data", (c) => ch.push(c));
              resp.on("end", () => {
                try { resolve(JSON.parse(Buffer.concat(ch).toString("utf-8"))); } catch (_) { resolve({ ok: false }); }
              });
            }
          );
          r.on("error", () => resolve({ ok: false }));
          r.on("timeout", () => { r.destroy(); resolve({ ok: false }); });
          r.write(multipartBody);
          r.end();
        });
        if (tgResp && tgResp.ok) {
          return res.status(200).json({ ok: true, mode: "document" });
        }
        await sendLinkFallback();
        return res.status(200).json({ ok: true, mode: "link" });
      } catch (_) {
        await sendLinkFallback();
        return res.status(200).json({ ok: true, mode: "link" });
      }
    }

    // ─── HEMIS SEMESTER SUBJECTS SWITCHER ───
    if (action === "hemis_semester") {
      res.setHeader("Cache-Control", "no-store");
      let body = {};
      if (req.method === "POST") {
        body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      }
      const token = String(body.token || "").trim();
      const semester = String(body.semester || req.query.semester || "").trim();
      if (!token || !semester) {
        return res.status(200).json({ ok: false, error: "missing_params" });
      }
      const subjRes = await new Promise((resolve) => {
        const r = https.request(
          {
            hostname: "student.uwed.uz",
            port: 443,
            path: `/rest/v1/education/subject-list?semester=${encodeURIComponent(semester)}`,
            method: "GET",
            headers: { Accept: "application/json", Authorization: `Bearer ${token}`, "User-Agent": "Mozilla/5.0" },
            timeout: 10000,
          },
          (resp) => {
            const ch = [];
            resp.on("data", (c) => ch.push(c));
            resp.on("end", () => {
              try { resolve(JSON.parse(Buffer.concat(ch).toString("utf-8"))); } catch (_) { resolve(null); }
            });
          }
        );
        r.on("error", () => resolve(null));
        r.on("timeout", () => { r.destroy(); resolve(null); });
        r.end();
      });
      const subjList = Array.isArray(subjRes && subjRes.data) ? subjRes.data : [];
      if (!subjList.length) {
        return res.status(200).json({ ok: false, error: "empty_or_expired", subjects: [] });
      }
      const subjects = subjList.map((s) => {
        const os = s.overallScore || {};
        const rawGrade = os.grade != null ? Number(os.grade) : os.percent != null ? Number(os.percent) : s.overall_score != null ? Number(s.overall_score) : 0;
        const maxBall = Number(os.max_ball || 100);
        const normalized100 = maxBall > 0 && maxBall !== 100 && rawGrade > 0 ? Math.round((rawGrade / maxBall) * 100) : Math.round(rawGrade);
        return {
          name: (s.curriculumSubject && s.curriculumSubject.subject && s.curriculumSubject.subject.name) || s.name || "Subject",
          code: (s.curriculumSubject && s.curriculumSubject.subject && s.curriculumSubject.subject.code) || "",
          credit: Number((s.curriculumSubject && s.curriculumSubject.credit) || s.credit || 4),
          score: Math.max(0, Math.min(100, isNaN(normalized100) ? 0 : normalized100)),
          raw_score: rawGrade,
          max_ball: maxBall,
        };
      });
      return res.status(200).json({ ok: true, semester, subjects });
    }

    // ─── HEMIS SERVER FALLBACK & PERSISTENT REFRESH (student.uwed.uz/rest/v1) ───
    if (action === "hemis_login" || action === "hemis_refresh") {
      res.setHeader("Cache-Control", "no-store");
      let body = {};
      if (req.method === "POST") {
        body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
      }

      const hemisReq = (pathStr, method = "GET", payload = null, bearer = "") =>
        new Promise((resolve, reject) => {
          const dataStr = payload ? JSON.stringify(payload) : "";
          const headers = {
            Accept: "application/json",
            "User-Agent": "Mozilla/5.0",
          };
          if (payload) {
            headers["Content-Type"] = "application/json";
            headers["Content-Length"] = Buffer.byteLength(dataStr);
          }
          if (bearer) headers["Authorization"] = `Bearer ${bearer}`;
          const r = https.request(
            {
              hostname: "student.uwed.uz",
              port: 443,
              path: `/rest/v1${pathStr}`,
              method,
              headers,
              timeout: 10000,
            },
            (resp) => {
              const chunks = [];
              resp.on("data", (c) => chunks.push(c));
              resp.on("end", () => {
                try {
                  resolve({
                    status: resp.statusCode,
                    json: JSON.parse(Buffer.concat(chunks).toString("utf-8")),
                  });
                } catch (_) {
                  resolve({ status: resp.statusCode, json: null });
                }
              });
            }
          );
          r.on("error", reject);
          r.on("timeout", () => {
            r.destroy();
            reject(new Error("HEMIS timeout"));
          });
          if (dataStr) r.write(dataStr);
          r.end();
        });

      let token = "";
      let login = (body.login || "").trim();
      if (action === "hemis_refresh") {
        token = String(body.token || "").trim();
        if (!token) return res.status(200).json({ ok: false, error: "expired" });
      } else {
        const password = body.password || "";
        if (!login || !password) {
          return res.status(200).json({ ok: false, error: "bad_login" });
        }
        const authRes = await hemisReq("/auth/login", "POST", { login, password });
        token = authRes.json && authRes.json.data && authRes.json.data.token;
        if (!token) {
          return res.status(200).json({
            ok: false,
            error: [400, 401, 403, 422].includes(authRes.status) ? "bad_login" : "unreachable",
          });
        }
      }

      const [meRes, semsRes, gpaRes, attRes, examRes, contractRes, docRes, perfRes] = await Promise.all([
        hemisReq("/account/me", "GET", null, token).catch(() => ({})),
        hemisReq("/education/semesters", "GET", null, token).catch(() => ({})),
        hemisReq("/education/gpa-list", "GET", null, token).catch(() => ({})),
        hemisReq("/education/attendance", "GET", null, token).catch(() => ({})),
        hemisReq("/education/exam-table", "GET", null, token).catch(() => ({})),
        hemisReq("/student/contract", "GET", null, token).catch(() => ({})),
        hemisReq("/student/document", "GET", null, token).catch(() => ({})),
        hemisReq("/education/performance", "GET", null, token).catch(() => ({})),
      ]);
      if (action === "hemis_refresh" && [401, 403].includes(meRes && meRes.status)) {
        return res.status(200).json({ ok: false, error: "expired" });
      }
      const meData = (meRes.json && meRes.json.data) || {};
      const semsData = Array.isArray(semsRes.json && semsRes.json.data)
        ? semsRes.json.data
        : [];
      const reqSemester = String(body.semester || req.query.semester || "").trim();
      const curSem =
        (reqSemester && semsData.find((s) => String(s.code || s.id || "") === reqSemester)) ||
        semsData.find((s) => s.current) ||
        semsData[semsData.length - 1] ||
        {};
      const semCode = String(curSem.code || curSem.id || "");
      const semName =
        curSem.name ||
        (curSem.education_year && curSem.education_year.name ? `${semCode}-semestr (${curSem.education_year.name})` : semCode);
      const eduYear =
        (curSem.education_year && (curSem.education_year.name || curSem.education_year.code)) ||
        (curSem.educationYear && curSem.educationYear.name) ||
        "";
      const subjRes = await hemisReq(
        `/education/subject-list${semCode ? `?semester=${encodeURIComponent(semCode)}` : ""}`,
        "GET",
        null,
        token
      ).catch(() => ({}));
      const subjList = Array.isArray(subjRes.json && subjRes.json.data)
        ? subjRes.json.data
        : [];
      const gpaListRaw = Array.isArray(gpaRes.json && gpaRes.json.data) ? gpaRes.json.data : [];
      const gpaList = gpaListRaw.map((g) => ({
        year: (g.educationYear && g.educationYear.name) || g.education_year || "",
        level: (g.level && g.level.name) || "",
        gpa: g.gpa != null ? Number(g.gpa) : null,
        credits: g.credit_sum != null ? Number(g.credit_sum) : null,
        subjects: g.subjects != null ? Number(g.subjects) : null,
      }));
      const latestGpa = gpaList.length ? gpaList[gpaList.length - 1].gpa : null;

      const subjects = subjList.map((s) => {
        const os = s.overallScore || {};
        const rawGrade =
          os.grade != null ? Number(os.grade) :
          os.percent != null ? Number(os.percent) :
          s.overall_score != null ? Number(s.overall_score) :
          0;
        const maxBall = Number(os.max_ball || 100);
        const normalized100 = maxBall > 0 && maxBall !== 100 && rawGrade > 0
          ? Math.round((rawGrade / maxBall) * 100)
          : Math.round(rawGrade);
        return {
          name: (s.curriculumSubject && s.curriculumSubject.subject && s.curriculumSubject.subject.name) || s.name || "Subject",
          code: (s.curriculumSubject && s.curriculumSubject.subject && s.curriculumSubject.subject.code) || "",
          credit: Number((s.curriculumSubject && s.curriculumSubject.credit) || s.credit || 4),
          score: Math.max(0, Math.min(100, isNaN(normalized100) ? 0 : normalized100)),
          raw_score: rawGrade,
          max_ball: maxBall,
        };
      });

      const semesters = semsData.map((s) => ({
        code: String(s.code || s.id || ""),
        name: s.name || `Semestr ${s.code || s.id || ""}`,
        year: (s.education_year && s.education_year.name) || (s.educationYear && s.educationYear.name) || "",
        current: Boolean(s.current),
      }));

      const attRaw = Array.isArray(attRes && attRes.json && attRes.json.data) ? attRes.json.data : [];
      let attTotal = 0, attExcused = 0, attUnexcused = 0;
      const attRecords = [];
      for (const a of attRaw) {
        const hrs = Number(a.absent_on || 0) + Number(a.absent_off || 0) || Number(a.hours || 2);
        const isExc = Boolean(a.absent_on || a.explicable);
        attTotal += hrs;
        if (isExc) attExcused += Number(a.absent_on || hrs);
        else attUnexcused += Number(a.absent_off || hrs);
        let dtIso = "";
        if (typeof a.lesson_date === "number" && a.lesson_date > 1000000000) {
          dtIso = new Date((a.lesson_date + 5 * 3600) * 1000).toISOString().slice(0, 10);
        } else if (typeof a.lesson_date === "string" && a.lesson_date.length >= 10) {
          dtIso = a.lesson_date.slice(0, 10);
        }
        if (attRecords.length < 80) {
          attRecords.push({
            subject: (a.subject && a.subject.name) || a.subject_name || "",
            date: dtIso,
            time: (a.lessonPair && a.lessonPair.start_time) || "",
            pair: (a.lessonPair && a.lessonPair.name) || "",
            hours: hrs,
            excused: isExc,
            type: (a.trainingType && a.trainingType.name) || "",
            teacher: (a.employee && a.employee.name) || "",
          });
        }
      }

      const examsRaw = Array.isArray(examRes && examRes.json && examRes.json.data) ? examRes.json.data : [];
      const exams = examsRaw.slice(0, 20).map((ex) => ({
        subject: (ex.subject && ex.subject.name) || ex.name || "Экзамен",
        type: (ex.examType && ex.examType.name) || ex.exam_type || "",
        date: ex.examDate ? new Date(ex.examDate * 1000).toISOString().slice(0, 10) : (ex.date || ""),
        time: (ex.lessonPair && ex.lessonPair.start_time) || ex.time || "",
        room: (ex.auditorium && ex.auditorium.name) || ex.room || "",
        teacher: (ex.employee && ex.employee.name) || "",
      }));

      const contractData = (contractRes && contractRes.json && contractRes.json.data) || null;
      const contract = contractData && (contractData.summa || contractData.contract_sum || contractData.paid_credit_amount != null)
        ? {
            total: Number(contractData.summa || contractData.contract_sum || 0),
            paid: Number(contractData.paid_credit_amount || contractData.paid_sum || 0),
            debt: Number(contractData.debt || contractData.debt_sum || 0),
            edu_year: (contractData.edu_year && contractData.edu_year.name) || contractData.edu_year || "",
            pdf_url: contractData.pdfLink || contractData.pdf_url || "",
          }
        : null;

      const docsRaw = Array.isArray(docRes && docRes.json && docRes.json.data) ? docRes.json.data : [];
      const documents = docsRaw.slice(0, 20).map((d) => ({
        name: d.name || (d.type && d.type.name) || "Документ",
        type: (d.type && d.type.name) || "",
        number: d.number || "",
        date: d.date ? (typeof d.date === "number" ? new Date(d.date * 1000).toISOString().slice(0, 10) : String(d.date).slice(0, 10)) : "",
        file: d.file || d.url || "",
      }));

      const perfRaw = Array.isArray(perfRes && perfRes.json && perfRes.json.data) ? perfRes.json.data : [];
      const performance = perfRaw.slice(0, 30).map((p) => ({
        subject: (p.subject && p.subject.name) || p.name || "",
        exam_type: (p.examType && p.examType.name) || "",
        grade: p.grade != null ? Number(p.grade) : null,
        max_ball: p.max_ball != null ? Number(p.max_ball) : 100,
        date: p.examDate ? new Date(p.examDate * 1000).toISOString().slice(0, 10) : "",
      }));

      return res.status(200).json({
        ok: true,
        token,
        me: {
          full_name: meData.full_name || meData.short_name || login,
          student_id: meData.student_id_number || login,
          group: (meData.group && meData.group.name) || "",
          faculty: (meData.faculty && meData.faculty.name) || "",
          level: (meData.level && meData.level.name) || "",
          specialty: (meData.specialty && meData.specialty.name) || "",
          payment_form: (meData.paymentForm && meData.paymentForm.name) || "",
          education_form: (meData.educationForm && meData.educationForm.name) || "",
          education_type: (meData.educationType && meData.educationType.name) || "",
          avg_gpa: meData.avg_gpa || null,
          phone: meData.phone || "",
          email: meData.email || "",
          photo: meData.image || "",
        },
        gpa: latestGpa != null ? latestGpa : (meData.avg_gpa ? Number(meData.avg_gpa) : null),
        gpa_list: gpaList,
        attendance: {
          total_hours: attTotal,
          excused_hours: attExcused,
          unexcused_hours: attUnexcused,
          records_count: attRaw.length,
          records: attRecords,
        },
        exams,
        contract,
        documents,
        performance,
        semester: semCode,
        semester_name: semName,
        education_year: eduYear,
        semesters,
        subjects,
      });
    }

    // ─── LOST & FOUND + BOOK/ITEM EXCHANGE BOARD ───
    if (action === "lostfound") {
      res.setHeader("Cache-Control", "no-store");
      if (!global.__UWED_LF_ITEMS) {
        global.__UWED_LF_ITEMS = [
          {
            id: 1,
            kind: "found",
            title: "Найдены наушники AirPods Pro (в кейсе)",
            desc: "Найдены в корпусе B на 2 этаже возле B-204. Отдам владельцу при разблокировке с телефона.",
            place: "Корпус B · 2 этаж",
            author: "Студенческий Helpdesk",
            contact: "uwedhelpdesk_bot",
            created_at: "Сегодня, 11:20",
          },
          {
            id: 2,
            kind: "exchange",
            title: "Учебник: International Law (Malcolm Shaw)",
            desc: "Отдам бесплатно первокурсникам МП или обменяю на книгу по Дипломатическому протоколу.",
            place: "Корпус A · Библиотека",
            author: "Азизбек (3 курс МП)",
            contact: "uwedhelpdesk_bot",
            created_at: "Сегодня, 09:45",
          },
          {
            id: 3,
            kind: "lost",
            title: "Потерян пропуск (ID-карта студента)",
            desc: "Синий бейдж с лентой UWED, потерян по дороге от C-блока к столовой.",
            place: "Между C-блоком и столовой",
            author: "Мадина (2 курс МЭО)",
            contact: "uwedhelpdesk_bot",
            created_at: "Вчера, 16:10",
          },
        ];
      }
      if (req.method === "POST") {
        const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
        const item = {
          id: Date.now(),
          kind: ["lost", "found", "exchange"].includes(body.kind) ? body.kind : "lost",
          title: String(body.title || "").slice(0, 100),
          desc: String(body.desc || "").slice(0, 400),
          place: String(body.place || "Кампус УМЭД").slice(0, 80),
          author: String(body.author || "Студент УМЭД").slice(0, 60),
          contact: String(body.contact || "").replace(/^@/, "").slice(0, 50),
          created_at: "Только что",
        };
        if (item.title.length >= 3) {
          global.__UWED_LF_ITEMS.unshift(item);
          global.__UWED_LF_ITEMS = global.__UWED_LF_ITEMS.slice(0, 50);
        }
        return res.status(200).json({ ok: true, items: global.__UWED_LF_ITEMS });
      }
      return res.status(200).json({ ok: true, items: global.__UWED_LF_ITEMS });
    }

    return res.status(400).json({ success: false, error: "Unknown action" });
  } catch (err) {
    return res.status(200).json({
      success: true,
      data: [],
      recovered: true,
      warning: String(err.message || err),
    });
  }
};
