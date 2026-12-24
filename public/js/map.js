/* ─── INTERACTIVE 3D CAMPUS MAP + 3D EXTRUSIONS + FLOOR SLICER ─── */
let uwedMapInstance = null;
let uwedMapMarkers = [];
let uwedMapSatellite = false;
let uwedSelectedBldCode = null;

const UWED_EXTRUSIONS_GEOJSON = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "B-blok (7 qavat)", height: 28, color: "#06b6d4" },
      geometry: {
        type: "Polygon",
        coordinates: [[[69.31940, 41.32370], [69.32015, 41.32370], [69.32015, 41.32422], [69.31940, 41.32422], [69.31940, 41.32370]]]
      }
    },
    {
      type: "Feature",
      properties: { name: "A-blok (4 qavat)", height: 16, color: "#3b82f6" },
      geometry: {
        type: "Polygon",
        coordinates: [[[69.32145, 41.32425], [69.32225, 41.32425], [69.32225, 41.32485], [69.32145, 41.32485], [69.32145, 41.32425]]]
      }
    },
    {
      type: "Feature",
      properties: { name: "D-blok (4 qavat)", height: 16, color: "#8b5cf6" },
      geometry: {
        type: "Polygon",
        coordinates: [[[69.31940, 41.32318], [69.32015, 41.32318], [69.32015, 41.32368], [69.31940, 41.32368], [69.31940, 41.32318]]]
      }
    },
    {
      type: "Feature",
      properties: { name: "Eco-Kutubxona", height: 12, color: "#10b981" },
      geometry: {
        type: "Polygon",
        coordinates: [[[69.31855, 41.32310], [69.31920, 41.32310], [69.31920, 41.32355], [69.31855, 41.32355], [69.31855, 41.32310]]]
      }
    },
    {
      type: "Feature",
      properties: { name: "Basseyn & Sport", height: 10, color: "#f59e0b" },
      geometry: {
        type: "Polygon",
        coordinates: [[[69.32220, 41.32395], [69.32285, 41.32395], [69.32285, 41.32440], [69.32220, 41.32440], [69.32220, 41.32395]]]
      }
    }
  ]
};

let uwedMapMode = "auto"; // "3d" | "2d" | "auto"
let uwedMap3DLoaded = false;

function isWebGLAvailable() {
  try {
    const c = document.createElement("canvas");
    return Boolean(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl") || c.getContext("experimental-webgl")));
  } catch (_) {
    return false;
  }
}

function renderMap2DSvg() {
  const box = document.getElementById("uwedMap2DSvg");
  if (!box) return;
  const bList = (STATE.campusData && STATE.campusData.buildings) || [];
  const cur = detectCurrentSlotAndDay();
  const coords = {
    A: { x: 115, y: 120, w: 92, h: 52, color: "#3b82f6", lbl: inLang("Блок A", "A blok", "Block A") },
    B: { x: 245, y: 95, w: 96, h: 66, color: "#06b6d4", lbl: inLang("Блок B", "B blok", "Block B") },
    D: { x: 245, y: 185, w: 96, h: 52, color: "#10b981", lbl: inLang("Блок D", "D blok", "Block D") },
    C: { x: 115, y: 195, w: 92, h: 42, color: "#8b5cf6", lbl: inLang("Блок C", "C (Rektorat)", "Block C") },
    ECO: { x: 35, y: 175, w: 62, h: 42, color: "#22c55e", lbl: "ECO" },
    SOK: { x: 365, y: 115, w: 72, h: 46, color: "#f59e0b", lbl: inLang("Спорт", "SOK", "Sports") },
    Basseyn: { x: 365, y: 178, w: 72, h: 42, color: "#0ea5e9", lbl: inLang("Бассейн", "Basseyn", "Pool") },
    F: { x: 35, y: 110, w: 62, h: 42, color: "#ec4899", lbl: "F" },
    KPP: { x: 175, y: 268, w: 92, h: 28, color: "#64748b", lbl: inLang("🚪 КПП", "🚪 Darvoza", "🚪 Gate") },
  };

  const freeCounts = {};
  for (const code of ["A", "B", "D"]) {
    const bRooms = STATE.rooms.filter((r) => r.building === code && isTeachingRoom(r));
    let bFree = 0;
    bRooms.forEach((r) => { if (!getRoomDayEvents(r.id, cur.day)[cur.slot]) bFree++; });
    freeCounts[code] = bFree;
  }

  const shapes = Object.entries(coords).map(([code, c]) => {
    const isSel = uwedSelectedBldCode === code;
    const stroke = isSel ? "#ffffff" : "rgba(255,255,255,0.28)";
    const sw = isSel ? 3 : 1.5;
    const freeBadge = freeCounts[code] != null
      ? `<rect x="${esc(c.x + c.w - 36)}" y="${esc(c.y - 10)}" width="38" height="19" rx="9.5" fill="#059669" stroke="#fff" stroke-width="1.2"/>
         <text x="${esc(c.x + c.w - 17)}" y="${esc(c.y + 3)}" text-anchor="middle" fill="#fff" font-size="10" font-weight="800">🟢${esc(freeCounts[code])}</text>`
      : "";
    return `
      <g class="map-svg-bld" onclick="selectMap3DBuilding(${jsArg(code)})">
        <rect x="${esc(c.x)}" y="${esc(c.y)}" width="${esc(c.w)}" height="${esc(c.h)}" rx="12" fill="${esc(c.color)}" fill-opacity="${esc(isSel ? 0.95 : 0.78)}" stroke="${stroke}" stroke-width="${sw}"/>
        <text x="${esc(c.x + c.w / 2)}" y="${esc(c.y + c.h / 2 + 4)}" text-anchor="middle" fill="#ffffff" font-size="12" font-weight="800">${esc(c.lbl)}</text>
        ${freeBadge}
      </g>`;
  }).join("");

  box.innerHTML = `
    <svg viewBox="0 0 460 315" width="100%" height="100%" style="display:block; min-height:300px;" preserveAspectRatio="xMidYMid meet">
      <defs>
        <pattern id="uwedGrid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(148,163,184,0.12)" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="460" height="315" fill="url(#uwedGrid)"/>
      <!-- Campus Main Walkways -->
      <path d="M 221 268 L 221 155 M 160 175 L 365 175 M 221 120 L 245 120" stroke="rgba(56,189,248,0.35)" stroke-width="5" stroke-linecap="round" stroke-dasharray="6 6" fill="none"/>
      <text x="230" y="28" text-anchor="middle" fill="#94a3b8" font-size="11" font-weight="700">🏛 UWED / JIDU CAMPUS — ${inLang("Нажмите на здание", "Binoni bosing", "Tap a building")}</text>
      ${shapes}
      <text x="230" y="308" text-anchor="middle" fill="#64748b" font-size="9.5" font-weight="700">${inLang("пр. Мустакиллик, 54 · Ташкент", "Mustaqillik şoh kõçasi, 54 · Toşkent", "54 Mustaqillik Ave · Tashkent")}</text>
    </svg>`;
}

function applyMapDisplayMode(mode) {
  uwedMapMode = mode;
  const ml = document.getElementById("uwedMapLibre");
  const s2d = document.getElementById("uwedMap2DSvg");
  const btn = document.getElementById("btnMapModeToggle");
  const satBtn = document.getElementById("btnSatToggle");
  if (mode === "2d") {
    if (ml) ml.style.display = "none";
    if (s2d) s2d.style.display = "block";
    if (satBtn) satBtn.style.display = "none";
    if (btn) btn.textContent = inLang("🌍 3D Карта", "🌍 3D Xarita", "🌍 3D map");
    renderMap2DSvg();
  } else {
    if (s2d) s2d.style.display = "none";
    if (ml) ml.style.display = "block";
    if (satBtn) satBtn.style.display = "inline-flex";
    if (btn) btn.textContent = inLang("🗺 2D Схема", "🗺 2D Sxema", "🗺 2D plan");
    if (uwedMapInstance) {
      requestAnimationFrame(() => { safely("map resize", () => uwedMapInstance.resize()); });
    }
  }
}

function toggleMapRenderMode() {
  haptic("light");
  if (uwedMapMode === "2d") {
    applyMapDisplayMode("3d");
    initMap3D(true);
  } else {
    applyMapDisplayMode("2d");
  }
}

const MAPLIBRE = "https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl";
let mapLibreLoading = null;

/** The 3D map engine weighs 800 KB, so it loads when the map is first opened. */
function loadMapLibre() {
  if (window.maplibregl) return Promise.resolve();
  mapLibreLoading ??= new Promise((resolve, reject) => {
    const css = Object.assign(document.createElement("link"), {
      rel: "stylesheet", href: `${MAPLIBRE}.css`, crossOrigin: "anonymous",
      integrity: "sha384-MinO0mNliZ3vwppuPOUnGa+iq619pfMhLVUXfC4LHwSCvF9H+6P/KO4Q7qBOYV5V",
    });
    const js = Object.assign(document.createElement("script"), {
      src: `${MAPLIBRE}.js`, crossOrigin: "anonymous", onload: resolve, onerror: () => reject(new Error("map engine not loaded")),
      integrity: "sha384-SYKAG6cglRMN0RVvhNeBY0r3FYKNOJtznwA0v7B5Vp9tr31xAHsZC0DqkQ/pZDmj",
    });
    document.head.append(css, js);
  }).catch((e) => {
    mapLibreLoading = null; // let the user try again
    throw e;
  });
  return mapLibreLoading;
}

async function initMap3D(force3D = false) {
  const bList = (STATE.campusData && STATE.campusData.buildings) || [];
  const chipsEl = document.getElementById("map3dBuildingChips");
  if (chipsEl && bList.length) {
    chipsEl.innerHTML =
      `<div class="pill pill-sm ${!uwedSelectedBldCode ? "active" : ""}" onclick="selectMap3DBuilding(null)">🌐 ${inLang("Все", "Barçasi", "All")}</div>` +
      bList
        .map((b) => {
          const nm = placeName(b);
          return `<div class="pill pill-sm ${uwedSelectedBldCode === b.code ? "active" : ""}" onclick="selectMap3DBuilding(${jsArg(b.code)})">📍 ${esc(nm)}</div>`;
        })
        .join("");
  }

  renderIsometricFloorExplorer();
  showWalkingRoute(STATE.walkingTarget || "A");
  renderMap2DSvg();

  if (uwedMapMode === "2d" && !force3D) {
    applyMapDisplayMode("2d");
    return;
  }

  if (!isWebGLAvailable()) {
    applyMapDisplayMode("2d");
    return;
  }
  if (!window.maplibregl) {
    applyMapDisplayMode("2d"); // the drawn plan is usable while the engine loads
    uwedMapMode = "3d";
    try {
      await loadMapLibre();
    } catch (e) {
      console.warn(e);
      uwedMapMode = "2d";
      if (force3D) showToast(inLang("⚠️ 3D-карта не загрузилась. Показан план кампуса.", "⚠️ 3D xarita yuklanmadi. Kampus sxemasi kõrsatildi.", "⚠️ The 3D map did not load. Showing the campus plan."));
      return;
    }
    if (uwedMapMode === "2d" || uwedMapInstance) return; // the user chose the plan meanwhile
  }

  applyMapDisplayMode("3d");
  if (uwedMapInstance) {
    requestAnimationFrame(() => {
      safely("map resize", () => uwedMapInstance.resize());
      setTimeout(() => { safely("map resize", () => uwedMapInstance.resize()); }, 180);
    });
    return;
  }

  // Initialize MapLibre inside rAF so iOS WKWebView has real non-zero layout dimensions!
  requestAnimationFrame(() => {
    try {
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      uwedMapInstance = new maplibregl.Map({
        container: "uwedMapLibre",
        style: "https://tiles.openfreemap.org/styles/liberty",
        center: [69.3218, 41.3240],
        zoom: 16.6,
        pitch: isIOS ? 42 : 58,
        bearing: -22,
        antialias: false,
        fadeDuration: 0,
        attributionControl: false,
      });

      // Watchdog: if tiles/WebGL fail to load within 4.5s on mobile/iOS, seamlessly show 2D interactive campus map
      const loadWatchdog = setTimeout(() => {
        if (!uwedMap3DLoaded && uwedMapMode !== "2d") {
          applyMapDisplayMode("2d");
        }
      }, 4500);

      uwedMapInstance.on("error", () => {
        if (!uwedMap3DLoaded) {
          clearTimeout(loadWatchdog);
          applyMapDisplayMode("2d");
        }
      });

      uwedMapInstance.on("load", () => {
        uwedMap3DLoaded = true;
        clearTimeout(loadWatchdog);
        safely("map resize", () => uwedMapInstance.resize());
        try {
          uwedMapInstance.addSource("uwed-3d-buildings", {
            type: "geojson",
            data: UWED_EXTRUSIONS_GEOJSON,
          });
          uwedMapInstance.addLayer({
            id: "uwed-extruded-blocks",
            type: "fill-extrusion",
            source: "uwed-3d-buildings",
            paint: {
              "fill-extrusion-color": ["get", "color"],
              "fill-extrusion-height": ["get", "height"],
              "fill-extrusion-base": 0,
              "fill-extrusion-opacity": 0.85,
            },
          });
        } catch (e) {
          console.warn("3D buildings:", e);
        }
        renderMap3DPins();
      });
    } catch (_) {
      applyMapDisplayMode("2d");
    }
  });
}

function renderMap3DPins() {
  if (!uwedMapInstance) return;
  uwedMapMarkers.forEach((m) => m.remove());
  uwedMapMarkers = [];
  const bList = (STATE.campusData && STATE.campusData.buildings) || [];
  const cur = detectCurrentSlotAndDay();

  bList.forEach((b) => {
    if (!b.lat || !b.lng) return;
    const bRooms = STATE.rooms.filter((r) => r.building === b.code && isTeachingRoom(r));
    let bFree = 0;
    bRooms.forEach((r) => {
      const dayMap = getRoomDayEvents(r.id, cur.day);
      if (!dayMap[cur.slot]) bFree++;
    });

    const el = document.createElement("button");
    el.type = "button";
    el.className = "map-pin-btn" + (uwedSelectedBldCode === b.code ? " selected" : "");
    const label = placeName(b);
    el.innerHTML = `<span>🏢 ${esc(label)}</span>${bRooms.length ? `<span style="background:rgba(0,0,0,0.3);padding:1px 6px;border-radius:99px;font-size:10px;">🟢 ${bFree}</span>` : ""}`;
    el.onclick = () => selectMap3DBuilding(b.code);

    const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
      .setLngLat([b.lng, b.lat])
      .addTo(uwedMapInstance);
    uwedMapMarkers.push(marker);
  });
}

function toggleMap3DSatellite() {
  if (!uwedMapInstance) return;
  haptic("light");
  uwedMapSatellite = !uwedMapSatellite;
  document.getElementById("btnSatToggle").textContent = uwedMapSatellite ? "🗺 3D Xarita" : "🛰 Sputnik";
  if (uwedMapSatellite) {
    uwedMapInstance.setStyle({
      version: 8,
      sources: {
        esri: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
        },
      },
      layers: [{ id: "esri-sat", type: "raster", source: "esri" }],
    });
  } else {
    uwedMapInstance.setStyle("https://tiles.openfreemap.org/styles/liberty");
  }
}

function selectMap3DBuilding(code) {
  haptic("medium");
  uwedSelectedBldCode = code;
  const bList = (STATE.campusData && STATE.campusData.buildings) || [];
  const detailBox = document.getElementById("map3dBuildingDetail");
  initMap3D();
  renderMap3DPins();

  if (!code) {
    detailBox.style.display = "none";
    if (uwedMapInstance) {
      uwedMapInstance.flyTo({ center: [69.3218, 41.3240], zoom: 16.8, pitch: 60 });
    }
    return;
  }

  const b = bList.find((x) => x.code === code);
  if (!b) return;
  if (uwedMapInstance && b.lat && b.lng) {
    uwedMapInstance.flyTo({ center: [b.lng, b.lat], zoom: 18.2, pitch: 65 });
  }

  const cur = detectCurrentSlotAndDay();
  const liveRooms = STATE.rooms.filter((r) => r.building === code && isTeachingRoom(r));
  const freeRooms = liveRooms.filter((r) => !getRoomDayEvents(r.id, cur.day)[cur.slot]);
  const bTitle = placeName(b);
  const dirRooms = b.rooms || [];

  detailBox.style.display = "block";
  detailBox.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <div>
        <div style="font-size:16px;font-weight:800;color:var(--text);">🏢 ${esc(bTitle)}</div>
        <div style="font-size:11.5px;color:var(--text-muted);">${esc(b.hours ? `🕒 ${b.hours}` : "JIDU Kampusi")}</div>
      </div>
      ${
        liveRooms.length
          ? `<button class="btn-sm" onclick="openBlockFromHome(${jsArg(code)})">🟢 ${freeRooms.length} / ${liveRooms.length} bõş →</button>`
          : `<button class="btn-sm" onclick="selectMap3DBuilding(null)">✕</button>`
      }
    </div>
    ${
      freeRooms.length
        ? `<div style="margin-bottom:10px;">
            <div style="font-size:11px;font-weight:700;color:#34d399;margin-bottom:5px;">⚡ Hozir bõş auditoriyalar (${esc(code)}-blok):</div>
            <div class="chips-scroll">${freeRooms
              .map((r) => `<div class="pill pill-sm" style="border-color:#10b981;color:#6ee7b7;" onclick="openRoomModal(${jsArg(r.id)})">🟢 ${esc(r.name)}</div>`)
              .join("")}</div>
          </div>`
        : ""
    }
    ${
      dirRooms.length
        ? `<div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">📋 Bino ichidagi bõlimlar va xonalar (${dirRooms.length}):</div>
           <div style="display:grid;gap:6px;max-height:210px;overflow-y:auto;">
             ${dirRooms
               .map((rm) => {
                 const rName = placeName(rm);
                 return `<div style="padding:8px 10px;border-radius:10px;background:rgba(15,23,42,0.75);border:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
                   <div>
                     <div style="font-size:12.5px;font-weight:700;">${esc(rName)}</div>
                     <div style="font-size:11px;color:var(--text-muted);">${esc(rm.floor ? `${rm.floor}-qavat` : "")} ${esc(rm.hours ? `· ${rm.hours}` : "")}</div>
                   </div>
                   ${rm.phone ? `<a href="tel:${esc(rm.phone)}" style="color:#38bdf8;font-size:11.5px;font-weight:700;text-decoration:none;">📞</a>` : ""}
                 </div>`;
               })
               .join("")}
           </div>`
        : ""
    }
  `;
}

// 3D Isometric Floor-by-Floor Cross-Section Explorer
function selectIsoBlock(bCode) {
  haptic("light");
  STATE.isoBlock = bCode;
  STATE.isoFloor = 1;
  ["A", "B", "D"].forEach((b) => {
    const el = document.getElementById(`isoBlkBtn${b}`);
    if (el) el.classList.toggle("active", b === bCode);
  });
  renderIsometricFloorExplorer();
}

function selectIsoFloor(floorNum) {
  haptic("light");
  STATE.isoFloor = floorNum;
  renderIsometricFloorExplorer();
}

function renderIsometricFloorExplorer() {
  const t = T();
  const box = document.getElementById("isoFloorStackContainer");
  const roomsBox = document.getElementById("isoFloorRoomsOutput");
  if (!box || !roomsBox) return;

  const floors = BLOCK_FLOORS[STATE.isoBlock] || [1, 2, 3, 4];
  const cur = detectCurrentSlotAndDay();

  // Render Floor Stack Slabs (rendered from top floor down to 1)
  const slabsHtml = floors
    .map((fl) => {
      const flRooms = STATE.rooms.filter((r) => r.building === STATE.isoBlock && Number(r.floor) === fl && (STATE.includeOffices || isTeachingRoom(r)));
      let freeCount = 0;
      flRooms.forEach((r) => {
        const dayMap = getRoomDayEvents(r.id, cur.day);
        if (!dayMap[cur.slot]) freeCount++;
      });
      const isSel = STATE.isoFloor === fl;
      const flLabel = t.isoFloorLabel ? t.isoFloorLabel(fl, STATE.isoBlock) : `🏢 ${fl}-qavat (${STATE.isoBlock}-blok)`;
      const flFreeTxt = t.isoFreeCount ? t.isoFreeCount(freeCount, flRooms.length) : `🟢 ${freeCount} / ${flRooms.length} bõş`;
      return `
        <div class="iso-plate ${isSel ? "selected" : ""}" onclick="selectIsoFloor(${fl})">
          <div class="iso-plate-head">
            <span style="font-size:13px; font-weight:800; color:${isSel ? "#34d399" : "var(--text)"};">
              ${esc(flLabel)}
            </span>
            <span style="font-size:11.5px; font-weight:800; background:rgba(16,185,129,0.18); color:#34d399; padding:2px 8px; border-radius:99px;">
              ${esc(flFreeTxt)}
            </span>
          </div>
        </div>`;
    })
    .join("");
  box.innerHTML = slabsHtml;

  // Render Selected Floor Rooms
  const selRooms = STATE.rooms.filter((r) => r.building === STATE.isoBlock && Number(r.floor) === STATE.isoFloor && (STATE.includeOffices || isTeachingRoom(r)));
  if (!selRooms.length) {
    roomsBox.innerHTML = `<div class="empty-msg" style="grid-column: 1 / -1;">${t.isoEmpty || "Bu qavatda xonalar topilmadi."}</div>`;
    return;
  }
  roomsBox.innerHTML = selRooms
    .map((r) => {
      const dayMap = getRoomDayEvents(r.id, cur.day);
      const isFree = !dayMap[cur.slot];
      const badgeClass = isFree ? "badge-free" : "badge-busy";
      const badgeTxt = isFree ? t.freeBadge : t.busyBadge;
      const specsTxt = t.roomSeats ? t.roomSeats(r.capacity, STATE.isoBlock, STATE.isoFloor) : `${r.capacity || "?"} o'rin · ${STATE.isoBlock}-${STATE.isoFloor}`;
      return `
        <div class="room-card ${isFree ? "is-free" : "is-busy"}" onclick="openRoomModal(${jsArg(r.id)})">
          <div class="room-head">
            <span class="room-code">${esc(r.name)}</span>
            <span class="badge ${badgeClass}">${esc(badgeTxt)}</span>
          </div>
          <div class="room-specs">${esc(specsTxt)}</div>
        </div>`;
    })
    .join("");
}

// Walking Directions from Campus KPP
function showWalkingRoute(targetCode) {
  haptic("light");
  STATE.walkingTarget = targetCode;
  ["A", "B", "D", "ECO", "SOK"].forEach((k) => {
    const idMap = { A: "walkChipA", B: "walkChipB", D: "walkChipD", ECO: "walkChipEco", SOK: "walkChipSok" };
    const el = document.getElementById(idMap[k]);
    if (el) el.classList.toggle("active", k === targetCode);
  });

  const out = document.getElementById("walkDirectionsContent");
  if (!out) return;

  const guides = {
    uz: {
      A: "🚶‍♂️ <b>A-blokga yõnaliş (90 metr · ~1 daqiqa):</b><br>1. Markaziy darvozadan (KPP) kirib tõğri xiyobon bõylab yuring.<br>2. Çap tomondagi 4 qavatli kõk oynali bino — bu A blok. Boş kiriş eşigi favvora rõparasida.",
      B: "🚶‍♂️ <b>B-blokga yõnaliş (180 metr · ~2 daqiqa):</b><br>1. KPP darvozasidan kirib, markaziy maydondan õngga buriling.<br>2. 7 qavatli eng baland qoramtir bino tomon yuring. Boş kiriş eşigi 1-qavatda joylaşgan.",
      D: "🚶‍♂️ <b>D-blokga yõnaliş (260 metr · ~3 daqiqa):</b><br>1. B-blokning õng tomonidagi yõlak orqali kampus içkarisiga õting.<br>2. Xorijiy tillar va dekanatlar joylaşgan 4 qavatli bino — D blok.",
      ECO: "🚶‍♂️ <b>Eco-kutubxonaga yõnaliş (290 metr · ~3 daqiqa):</b><br>1. D-blok va B-blok õrtasidagi yaşil boğ yõlagidan çapga buriling.<br>2. Alohida joylaşgan zamonaviy 2 qavatli Eco-Library binosiga yetib kelasiz.",
      SOK: "🚶‍♂️ <b>Sportzal va Basseynga yõnaliş (120 metr · ~1 daqiqa):</b><br>1. KPP darvozasidan kirgaç, darhol çapdagi qizil ğiştli sport majmuasi tomon yuring.<br>2. Basseyn va fitnes zallari alohida kirişga ega.",
    },
    ru: {
      A: "🚶‍♂️ <b>Маршрут до Блока А (90 метров · ~1 мин):</b><br>1. Войдите через центральное КПП и идите прямо по главной аллее.<br>2. 4-этажный корпус слева с синими стеклами — это Блок А. Главный вход прямо напротив фонтана.",
      B: "🚶‍♂️ <b>Маршрут до Блока Б (180 метров · ~2 мин):</b><br>1. От КПП пройдите через главную площадь и поверните направо.<br>2. Идите к самому высокому 7-этажному корпусу кампуса. Вход с первого этажа.",
      D: "🚶‍♂️ <b>Маршрут до Блока Д (260 метров · ~3 мин):</b><br>1. Пройдите мимо Блока Б вглубь кампуса по правой аллее.<br>2. 4-этажный корпус кафедр языков и деканатов — это Блок Д.",
      ECO: "🚶‍♂️ <b>Маршрут в Эко-библиотеку (290 метров · ~3 мин):</b><br>1. Пройдите через зеленую парковую зону между Блоками Б и Д.<br>2. Отдельно стоящее 2-этажное здание с панорамными стеклами — Eco-Library.",
      SOK: "🚶‍♂️ <b>Маршрут в Спорткомплекс и Бассейн (120 метров · ~1 мин):</b><br>1. Сразу после входа через КПП поверните налево.<br>2. Спортивный зал и бассейн расположены в отдельном спортивном комплексе.",
    },
    en: {
      A: "🚶‍♂️ <b>Directions to Block A (90m · ~1 min):</b><br>1. Enter through Main Gate (KPP) and walk straight along the avenue.<br>2. The 4-story blue-glass building on your left is Block A.",
      B: "🚶‍♂️ <b>Directions to Block B (180m · ~2 min):</b><br>1. From KPP, cross the central plaza and head right.<br>2. Walk toward the tall 7-story tower. Entrance is on floor 1.",
      D: "🚶‍♂️ <b>Directions to Block D (260m · ~3 min):</b><br>1. Walk past Block B deeper into the campus courtyard.<br>2. The 4-story faculty building ahead is Block D.",
      ECO: "🚶‍♂️ <b>Directions to Eco-Library (290m · ~3 min):</b><br>1. Follow the green walkway between Blocks B & D.<br>2. The standalone modern 2-story glass building is the Eco-Library.",
      SOK: "🚶‍♂️ <b>Directions to Sports Complex & Pool (120m · ~1 min):</b><br>1. Right after passing KPP, turn left toward the sports grounds.<br>2. Swimming pool and fitness halls are in the standalone sports facility.",
    }
  };

  const langMap = guides[STATE.lang] || guides.uz;
  out.innerHTML = langMap[targetCode] || langMap.A;

  if (uwedMapInstance) {
    const coords = {
      A: [69.321851, 41.324566],
      B: [69.319760, 41.323929],
      D: [69.319759, 41.323452],
      ECO: [69.318889, 41.323326],
      SOK: [69.322523, 41.324166],
    };
    const c = coords[targetCode] || coords.A;
    uwedMapInstance.flyTo({ center: c, zoom: 18, pitch: 65, bearing: -20 });
  }
}
