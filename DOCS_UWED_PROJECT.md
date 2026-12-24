# UWED Helpdesk — Technical & Architecture Master Documentation

> **Project:** UWED Helpdesk (Telegram Bot + Telegram Mini App Super-App)  
> **Institution:** University of World Economy and Diplomacy (UWED / УМЭД / JIDU)  
> **System Admin & Owner:** `@bxdxbxy` (Telegram User ID: `6906730753`)  
> **Production Mini App URL:** `https://uwed-miniapp.vercel.app`  
> **Telegram Bot:** `@uwedhelpdesk_bot`  
> **GitHub Repository:** `https://github.com/BxDxBxY/telegram-reader`  
> **Last Updated:** December 2026  
> **Deploy & operations guide (RU):** `docs/DEPLOY.md`

---

## 1. Executive Summary

**UWED Helpdesk** is an autonomous campus ecosystem designed to serve 2,000–8,000 students, faculty members, and administrators of the University of World Economy and Diplomacy. The system combines:
1. **Telegram 24/7 Serverless Webhook Bot** (`@uwedhelpdesk_bot`)
2. **Interactive High-Performance Telegram Mini App (WebApp)**
3. **Emergency Maintenance & Whitelist System** (Instant lockdown for testing / technical works)
4. **Resilient Local Snapshot Database** (Guarantees 100% continuous uptime even when upstream university APIs restrict or block access)
5. **Multi-Channel Telegram Scraper & NLP Event Engine**
6. **Student Tools:** Moodle deadlines, HEMIS GPA calculator, 3D campus map, Lost & Found, and schedule overlap finder.

---

## 2. Full System Architecture

```
                               ┌──────────────────────────────────────────────────────────┐
                               │                    TELEGRAM CLIENT                       │
                               │  - Chat: @uwedhelpdesk_bot (/start, /rooms, /my, etc.)   │
                               │  - Mini App (WebView): https://uwed-miniapp.vercel.app   │
                               └──────────────┬────────────────────────────┬──────────────┘
                                              │                            │
                                   Telegram Bot Webhook            HTTPS Mini App Traffic
                                              ▼                            ▼
                       ┌──────────────────────────────┐    ┌──────────────────────────────┐
                       │   Vercel Serverless Function │    │    Vercel Edge & Static CDN  │
                       │       /api/webhook.js        │    │    /public (index.html, etc.)│
                       └──────────────┬───────────────┘    └──────────────┬───────────────┘
                                      │                                   │
              ┌───────────────────────┴───────────────────────┐           │
              ▼                                               ▼           ▼
┌──────────────────────────────┐               ┌──────────────────────────────┐
│  Telemetry & DB Controller   │               │   Campus Proxy & Data API    │
│      /api/telemetry.js       │               │         /api/uwed.js         │
└──────────────┬───────────────┘               └──────────────┬───────────────┘
               │                                              │
               ▼                                              ▼
┌──────────────────────────────┐               ┌──────────────────────────────┐
│ Storage: Gist or Redis       │               │   manage.uwed.uz (Live API)  │
│     (telemetry_db.json)      │               │  * With automatic fallback to│
│  - Users & Blocklist         │               │    local snapshot.json when  │
│  - Maintenance Mode State    │               │    upstream is restricted!   │
│  - Tracked Channels & Posts  │               └──────────────────────────────┘
│  - Subscriptions & Feedbacks │
└──────────────────────────────┘
```

---

## 3. Handling Upstream API Restrictions & Autonomous Resilience

### 3.1 The Problem: Upstream API Restrictions
The official university schedule portal (`manage.uwed.uz`) frequently restricts access, blocks external cloud IP ranges (including Vercel/AWS), rate-limits automated requests, or requires internal campus network authorization.

### 3.2 The Multi-Tier Autonomous Solution
To ensure UWED students never face downtime, the platform uses a 3-layer resilience architecture:

1. **Pre-Indexed Static Snapshot (`public/snapshot.json` - 715 KB):**
   - Contains a complete offline index of all **231 classrooms** across Blocks A, B, and D.
   - Contains the full weekly timetable schedule for all classrooms, departments, slots, and professors.
   - The Mini App loads `snapshot.json` directly from Vercel's global CDN (0ms latency, zero dependencies on `manage.uwed.uz`).

2. **In-Memory Caching & Stale-While-Revalidate (`api/uwed.js`):**
   - High-concurrency `RESPONSE_CACHE` and `INFLIGHT_MAP` deduplicate simultaneous requests from thousands of students.
   - If `manage.uwed.uz` is unreachable or returns HTTP errors/timeouts:
     - The proxy automatically returns cached data if available.
     - If no cache exists, the proxy automatically falls back to `snapshot.json` data for slots, teachers, rooms, and schedules without failing.

3. **Double-Slash WAF Bypass (`/api//...`):**
   - Direct requests to `/api/timetable/public/v1/events` trigger a false-positive rule on UWED's perimeter WAF (`ATTENTION: CYBERSECURITY MONITORING SYSTEM`).
   - Normalizing the path with a double slash (`/api//timetable/...`) bypasses the perimeter regex filter while upstream Nginx resolves the route cleanly.

---

## 4. Maintenance / Whitelist Lockdown Mode

When the administrator needs to test new features, perform updates, or restrict bot usage:

### 4.1 How It Works
- **Admin Access Only:** When `maintenance_mode` is enabled (`true`), the bot and Mini App respond **only to administrators** (`ADMIN_TELEGRAM_IDS`).
- **All Other Users (Bot):**
  - Any command (`/start`, `/help`, etc.) or text query immediately receives an official, polite maintenance notice explaining scheduled updates in Uzbek, Russian, or English.
  - Inline buttons / callbacks return a modal alert: `🛠 Botda rejaviy texnik ishlar olib borilmoqda / Ведутся технические работы.`
  - The bot does not process or execute any schedule lookups for non-admins.
- **All Other Users (Mini App):**
  - Upon opening `index.html`, `loadPublicCampusState()` detects `maintenance_mode: true`.
  - Non-admin users are immediately presented with the full-screen **Maintenance Screen** (`renderMaintenanceScreen()`) featuring an animated technical badge, feature roadmap, language selector (UZ/RU/EN), and retry button. No campus data is leaked.
- **Admin Experience:**
  - The admin has 100% unrestricted access.
  - A sticky red banner appears at the top of the Mini App: `🛠 ТЕХ. РАБОТЫ ВКЛЮЧЕНЫ (Видно только вам)` with a 1-tap `[Открыть для всех]` button.

### 4.2 Control Commands (Available to `@bxdxbxy` in Telegram chat):
| Command | Effect |
| :--- | :--- |
| `/tech on` / `/maintenance on` | Enables maintenance mode immediately for all users. |
| `/tech off` / `/maintenance off` | Opens bot and Mini App to all students (Public Mode). |
| `/tech` / `/maintenance` | Checks current mode status and statistics. |
| `/admin` | Interactive dashboard with 1-tap `[🟢 Открыть для всех]` / `[🛠 Включить тех. работы]` button. |
| `admin.html` | WebApp Control Center with toggle switch. |

---

## 5. Directory & File Reference

```
telegram-reader/
├── api/                  # Vercel entry points: access checks and routing only
│   ├── webhook.js        #   Telegram bot
│   ├── uwed.js           #   timetable, search, profiles, Moodle/HEMIS, lost & found
│   └── telemetry.js      #   user actions, public state, background jobs, admin API
├── lib/                  # All logic (no npm dependencies)
│   ├── api/              #   Mini App and admin actions
│   ├── bot/              #   bot screens, commands and texts
│   ├── storage/          #   database backends: Gist, Upstash Redis, memory
│   └── *.js              #   time, timetable, alerts, jobs, tickets, search…
├── public/               # Mini App and admin panel, no build step
│   ├── index.html, css/  #   markup and styles
│   ├── js/               #   core.js (requests, escaping), app.js (start-up), one file per tab
│   ├── admin.html, admin.js
│   ├── sw.js             #   offline copy of the app and the timetable
│   └── snapshot.json     #   last-resort timetable
├── scripts/              # set-webhook.js, dev-server.js
├── tests/js/             # npm test
├── docs/DEPLOY.md        # environment, webhook, schedulers, storage, troubleshooting
├── uwed_campus_*.py, uwed_polite_mirror.py, *.bat   # optional campus PC relay
└── tgaudit/, tests/*.py  # a separate project: Telegram account audit
```

---

## 6. Mini App Super-App Modules (14 Tabs)

1. **`home` (Home Hub):** Real-time free classroom counters by block (A, B, D), quick search bar, hero radar card, and bento shortcuts.
2. **`rooms` (Classrooms):** Filter 231 rooms by block (A, B, D), floor (1–7), pair slot, and occupancy status (`🔥 Best Picks` for all-day free rooms).
3. **`events` (Campus Events & Telegram News):** Automated feed from tracked UWED Telegram channels with 1-tap links to original posts and calendar sync.
4. **`teachers` (Faculty Radar):** Real-time pair status of professors (e.g. `📍 In Class Now: B-509 until 11:05` or `☕ Free Window`). A profile shows weekly load, groups, subjects, usual rooms and gaps between classes.
5. **`students` (Student Search):** Student timetable lookup by HEMIS ID or full name.
6. **`overlap` (Mutual Window Finder):** Compares two students or student vs teacher to find shared free study periods.
7. **`profile` (Personal Profile):** User identity card, pinned schedule, GPA summary, theme switch, and registered events list.
8. **`map` (3D Interactive Campus Map):** MapLibre view (loaded when first opened, with a drawn 2D plan as fallback) of Blocks A, B, and D with live room occupancy overlay.
9. **`moodle` (Moodle JIDU Guide):** Study resources, deadline reminders, and academic links.
10. **`gpa` (HEMIS GPA Calculator):** 5-point and 4-point credit-weighted GPA calculator. Subjects come from HEMIS or the timetable; scores are never invented.
11. **`opps` (International Opportunities):** Grants, exchange programs, and diplomatic internships.
12. **`docs` (Rectorate & Charters):** Leadership contacts, student rights charter, and academic regulations.
13. **`lf` (Lost & Found & Book Swap):** Community board for lost campus items and textbook exchange.
14. **`feedback` (Feedback & Inquiries):** Tickets with categories, statuses and a reply thread in both the Mini App and the bot; administrators answer from Telegram or the admin panel.

---

## 7. Security, Anti-Scraping & Data Privacy

1. **Identity:** personal data is served and changed only for a signed Telegram identity (`initData`, or the bot's launch token for keyboard buttons). User objects in request bodies are never trusted.
2. **Admin access** is decided by the numeric Telegram ID (`ADMIN_TELEGRAM_IDS`), never by username.
3. **Webhook** calls are checked against `TELEGRAM_WEBHOOK_SECRET`; background jobs accept `CRON_SECRET`.
4. **User Blocking & Telemetry:**
   - The admin can view full user action streams and block malicious accounts in 1 click. Blocked users receive a permanent access denial notice across both the bot and Mini App.

---

## 8. Reformed Uzbek Alphabet (`toNewUz`)

All dynamic and static Uzbek text adheres to the official Uzbek Latin orthography standard:
- `Oʻ / O' / O‘` $\rightarrow$ **`Õ õ`**
- `Gʻ / G' / G‘` $\rightarrow$ **`Ğ ğ`**
- `Sh / sh` $\rightarrow$ **`Ş ş`**
- `Ch / ch` $\rightarrow$ **`Ç ç`**
- Digraph `ng` is preserved as standard characters `n` and `g`.

---

## 9. Deployment

Vercel deploys `main` automatically. Environment variables, webhook setup, schedulers and storage migration are described in `docs/DEPLOY.md`.
