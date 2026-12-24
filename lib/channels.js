"use strict";
// Imports posts from public Telegram channels as campus event cards.
const { request } = require("./http");
const log = require("./log");

function cleanChannelHandle(raw) {
  return String(raw || "")
    .trim()
    .replace(/^https?:\/\/(t\.me|telegram\.me)\/(s\/)?/i, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0]
    .replace(/[^a-zA-Z0-9_]/g, "")
    .toLowerCase();
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .trim();
}

function detectEventCategory(text) {
  const s = String(text || "").toLowerCase();
  if (/grant|stipendi|intern|amaliyot|стажиров|грант|стипенд|career|vacancy|tanlov|конкурс/i.test(s)) {
    return "career";
  }
  if (/mun\b|zakovat|заковат|club|klub|клуб|debate|дебат|sport|turnir|турнир|cup|кубок|tedx/i.test(s)) {
    return "clubs";
  }
  if (/elchi|ambassador|посол|diplomat|дипломат|protocol|протокол|mid\b|tiv\b|мид|un\b|bmt\b|оон/i.test(s)) {
    return "diplomacy";
  }
  return "campus";
}

/**
 * Smart NLP Extractor for Telegram Posts:
 * Extracts explicit event dates (DD.MM.YYYY, DD-month, etc.), event times (14:00),
 * and UWED room/hall locations (B-201, A-305, Majlislar zali, etc.) from post text.
 */
function extractEventDetailsFromPost(cleanText, postDateStr, postTimeStr, channelHandle) {
  const s = String(cleanText || "");
  let detectedDate = postDateStr;
  let detectedTime = postTimeStr;
  let detectedLocation = `@${channelHandle}`;
  let isScheduledEvent = false;

  const yearNow = Number(postDateStr.slice(0, 4)) || 2026;

  // 1. Check DD.MM.YYYY or DD/MM/YYYY or DD.MM
  const dmyMatch = s.match(/\b(0?[1-9]|[12]\d|3[01])[./](0?[1-9]|1[0-2])(?:[./](202\d))?\b/);
  if (dmyMatch) {
    const dd = String(dmyMatch[1]).padStart(2, "0");
    const mm = String(dmyMatch[2]).padStart(2, "0");
    const yyyy = dmyMatch[3] || String(yearNow);
    detectedDate = `${yyyy}-${mm}-${dd}`;
    isScheduledEvent = true;
  } else {
    // 2. Check Month names in UZ / RU / EN (e.g., "12-noyabr", "15 ноября", "November 15")
    const monthsMap = {
      yanvar: "01", январ: "01", january: "01", jan: "01",
      fevral: "02", феврал: "02", february: "02", feb: "02",
      mart: "03", март: "03", march: "03", mar: "03",
      aprel: "04", апрел: "04", april: "04", apr: "04",
      may: "05", май: "05", мая: "05",
      iyun: "06", июн: "06", june: "06", jun: "06",
      iyul: "07", июл: "07", july: "07", jul: "07",
      avgust: "08", август: "08", august: "08", aug: "08",
      sentabr: "09", сентябр: "09", september: "09", sep: "09",
      oktabr: "10", октябр: "10", october: "10", oct: "10",
      noyabr: "11", ноябр: "11", november: "11", nov: "11",
      dekabr: "12", декабр: "12", december: "12", dec: "12",
    };
    const monthRegex = new RegExp(
      `\\b(\\d{1,2})\\s*[-–]?\\s*(${Object.keys(monthsMap).join("|")})[a-zа-я]*\\b`,
      "i"
    );
    const m1 = s.match(monthRegex);
    if (m1) {
      const dd = String(m1[1]).padStart(2, "0");
      const mm = monthsMap[m1[2].toLowerCase()] || "11";
      detectedDate = `${yearNow}-${mm}-${dd}`;
      isScheduledEvent = true;
    }
  }

  // 3. Check explicit Time in text (e.g., "soat 14:00", "в 15:30", "⏰ 11:00")
  const timeMatch =
    s.match(/(?:soat|соат|в|at|⏰|🕒|vaqti|время)\s*[:\-]?\s*([01]?\d|2[0-3])[:.]([0-5]\d)/i) ||
    s.match(/\b(0[89]|1\d|2[01]):([0-5]\d)\b/);
  if (timeMatch) {
    detectedTime = `${String(timeMatch[1]).padStart(2, "0")}:${timeMatch[2]}`;
    isScheduledEvent = true;
  }

  // 4. Check explicit UWED Room or Hall (e.g. "B-201", "A-305", "D-102", "Majlislar zali", "Coworking")
  const roomMatch = s.match(/\b([ABD])\s*[-–]\s*(\d{3}[a-zA-Z]?)\b/);
  if (roomMatch) {
    detectedLocation = `${roomMatch[1].toUpperCase()}-${roomMatch[2]}`;
    isScheduledEvent = true;
  } else if (/majlislar zali|актовый зал|конференц|conference hall/i.test(s)) {
    detectedLocation = "UWED Majlislar zali";
    isScheduledEvent = true;
  } else if (/coworking|коворкинг/i.test(s)) {
    detectedLocation = "B blok Coworking";
    isScheduledEvent = true;
  } else if (/kutubxona|библиотек|library|arm\b/i.test(s)) {
    detectedLocation = "UWED Library (ARM)";
  }

  return {
    date: detectedDate,
    time: detectedTime,
    location: detectedLocation,
    is_scheduled_event: isScheduledEvent,
  };
}

/** Parse the public web preview (t.me/s/<channel>) into event cards. Pure. */
function parseChannelHtml(html, clean, limit = 6) {
  const blocks = html.split("tgme_widget_message_wrap");
  const items = [];
  for (let i = 1; i < blocks.length; i++) {
    const blk = blocks[i];
    const postMatch = blk.match(/data-post="([^"]+)"/);
    const textMatch = blk.match(
      /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/
    );
    const timeMatch = blk.match(/datetime="([^"]+)"/);
    if (!postMatch || !textMatch) continue;
    const postRef = postMatch[1]; // e.g. uwed_official/10383
    const postIdNum = postRef.split("/")[1] || "";
    const cleanText = decodeHtmlEntities(textMatch[1]);
    if (!cleanText || cleanText.length < 18) continue;
    const lines = cleanText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const firstLine = (lines[0] || cleanText).slice(0, 115);
    const bodyDesc = lines.slice(1).join(" ").slice(0, 280) || cleanText.slice(0, 240);
    const isoRaw = timeMatch ? timeMatch[1] : new Date().toISOString();
    const dtObj = new Date(isoRaw);
    const tashkentMs = isNaN(dtObj.getTime())
      ? Date.now() + 5 * 3600 * 1000
      : dtObj.getTime() + 5 * 3600 * 1000;
    const tashkentIso = new Date(tashkentMs).toISOString();
    const postDateStr = tashkentIso.slice(0, 10);
    const postTimeStr = tashkentIso.slice(11, 16);

    const parsedMeta = extractEventDetailsFromPost(
      cleanText,
      postDateStr,
      postTimeStr,
      clean
    );

    items.push({
      id: `tg_${postRef.replace("/", "_")}`,
      post_id: postIdNum,
      category: detectEventCategory(cleanText),
      title_uz: firstLine,
      title_ru: firstLine,
      title_en: firstLine,
      date: parsedMeta.date,
      time: parsedMeta.time,
      post_date: postDateStr,
      location: parsedMeta.location,
      channel_name: `@${clean}`,
      channel_handle: clean,
      tg_link: `https://t.me/${postRef}`,
      desc_uz: bodyDesc,
      desc_ru: bodyDesc,
      desc_en: bodyDesc,
      from_channel: true,
      is_scheduled_event: parsedMeta.is_scheduled_event,
      approved: true,
      sort_ts: isNaN(dtObj.getTime()) ? Date.now() : dtObj.getTime(),
    });
  }
  items.sort((a, b) => (b.sort_ts || 0) - (a.sort_ts || 0));
  return items.slice(0, limit);
}

async function fetchTelegramChannelPosts(handle, limit = 6) {
  const clean = cleanChannelHandle(handle);
  if (!clean) return [];
  try {
    const res = await request(`https://t.me/s/${clean}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
      timeoutMs: 6500,
    });
    return res.status === 200 ? parseChannelHtml(res.body.toString("utf-8"), clean, limit) : [];
  } catch (e) {
    log.warn("channels.fetch_failed", { channel: clean, error: e });
    return [];
  }
}

/** Refresh `db.channel_posts` in place; the caller saves. Returns posts fetched. */
async function syncTrackedChannels(db) {
  const channels = (db.tracked_channels || []).slice(0, 10);
  const results = await Promise.all(channels.map((ch) => fetchTelegramChannelPosts(ch, 6)));
  // A channel that failed to load keeps its previous posts.
  const failed = new Set(channels.filter((_, i) => !results[i].length).map(cleanChannelHandle));
  const kept = (db.channel_posts || []).filter((p) => failed.has(cleanChannelHandle(p.channel_name)));
  const posts = [...results.flat(), ...kept].sort((a, b) => (b.sort_ts || 0) - (a.sort_ts || 0));
  if (posts.length) db.channel_posts = posts.slice(0, 36);
  db.last_channel_sync_ms = Date.now();
  return results.flat().length;
}

module.exports = { cleanChannelHandle, extractEventDetailsFromPost, parseChannelHtml, detectEventCategory, decodeHtmlEntities, syncTrackedChannels };
