/**
 * File: public/app.js
 * Purpose: Project core logic with inline documentation.
 */

const map = L.map("map").setView([36.3, 127.8], 7);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 18,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

const FAVORITE_DEFS = [
  { id: "home", label: "집" },
  { id: "office", label: "사무실" },
  { id: "factory", label: "공장" },
  { id: "lodging", label: "숙소" },
];
const FAVORITE_STORAGE_KEY = "opinet_favorites_v1";

const fromInput = document.getElementById("from");
const toInput = document.getElementById("to");
const searchBtn = document.getElementById("searchBtn");
const metaEl = document.getElementById("meta");
const listEl = document.getElementById("list");
const fromNearbyListEl = document.getElementById("fromNearbyList");
const toNearbyListEl = document.getElementById("toNearbyList");
const errorEl = document.getElementById("error");
const nationwideRefEl = document.getElementById("nationwideRef");
const viaListEl = document.getElementById("viaList");
const clearViaBtn = document.getElementById("clearViaBtn");
const favoriteGridEl = document.getElementById("favoriteGrid");

const addrModal = document.getElementById("addrModal");
const addrModalBackdrop = document.getElementById("addrModalBackdrop");
const addrModalClose = document.getElementById("addrModalClose");
const addrQuery = document.getElementById("addrQuery");
const addrResults = document.getElementById("addrResults");
const addrModalTitle = document.getElementById("addrModalTitle");

const selectedAddress = {
  from: null,
  to: null,
};

const modalState = {
  type: "field",
  target: "from",
  favoriteId: null,
};

/**
 * emptyFavorites: internal helper.
 */
function emptyFavorites() {
  return Object.fromEntries(FAVORITE_DEFS.map((f) => [f.id, null]));
}

/**
 * loadFavorites: internal helper.
 */
function loadFavorites() {
  const base = emptyFavorites();
  try {
    const raw = localStorage.getItem(FAVORITE_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    for (const def of FAVORITE_DEFS) {
      const item = parsed?.[def.id];
      if (item && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lon))) {
        base[def.id] = {
          name: String(item.name || "").trim(),
          lat: Number(item.lat),
          lon: Number(item.lon),
        };
      }
    }
    return base;
  } catch {
    return base;
  }
}

/**
 * saveFavorites: internal helper.
 */
function saveFavorites() {
  localStorage.setItem(FAVORITE_STORAGE_KEY, JSON.stringify(favorites));
}

let favorites = loadFavorites();

let routeLayer = null;
let startMarker = null;
let endMarker = null;
const routeStationMarkers = new Map();
const fromNearbyMarkers = new Map();
const toNearbyMarkers = new Map();
const viaMarkers = new Map();
const selectedViaPoints = [];
let currentRestAreaOnly = false;
let routeListExpanded = false;
const ROUTE_REQUEST_TIMEOUT_MS = 130000;
const ROUTE_META_TIMEOUT_TEXT = "조회 중... (최대 120초)";

/**
 * clearLayers: internal helper.
 */
function clearLayers() {
  if (routeLayer) map.removeLayer(routeLayer);
  if (startMarker) map.removeLayer(startMarker);
  if (endMarker) map.removeLayer(endMarker);
  for (const m of routeStationMarkers.values()) map.removeLayer(m);
  for (const m of fromNearbyMarkers.values()) map.removeLayer(m);
  for (const m of toNearbyMarkers.values()) map.removeLayer(m);
  for (const m of viaMarkers.values()) map.removeLayer(m);
  routeStationMarkers.clear();
  fromNearbyMarkers.clear();
  toNearbyMarkers.clear();
  viaMarkers.clear();
}

/**
 * formatDistance: internal helper.
 */
function formatDistance(m) {
  return `${(m / 1000).toFixed(1)}km`;
}

/**
 * formatDuration: internal helper.
 */
function formatDuration(s) {
  const h = Math.floor(s / 3600);
  const min = Math.round((s % 3600) / 60);
  return `${h}시간 ${min}분`;
}

/**
 * viaPointKey: internal helper.
 */
function viaPointKey(point) {
  const lat = Number(point.lat).toFixed(6);
  const lon = Number(point.lon).toFixed(6);
  return `${lat},${lon}`;
}

/**
 * removeViaPointByKey: internal async helper.
 */
async function removeViaPointByKey(key) {
  const idx = selectedViaPoints.findIndex((v) => viaPointKey(v) === key);
  if (idx >= 0) {
    selectedViaPoints.splice(idx, 1);
    renderViaList();
    await search();
  }
}

/**
 * renderViaList: internal helper.
 */
function renderViaList() {
  viaListEl.innerHTML = "";

  if (!selectedViaPoints.length) {
    viaListEl.innerHTML = '<div class="meta">선택된 경유지가 없습니다.</div>';
    return;
  }

  selectedViaPoints.forEach((point, idx) => {
    const key = viaPointKey(point);
    const chip = document.createElement("div");
    chip.className = "via-chip";
    chip.innerHTML = `
      <span>${idx + 1}. ${point.name}</span>
      <button type="button" data-key="${key}" aria-label="경유지 삭제">삭제</button>
    `;
    chip.querySelector("button")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      await removeViaPointByKey(key);
    });
    viaListEl.appendChild(chip);
  });
}

/**
 * addViaPoint: internal async helper.
 */
async function addViaPoint(station) {
  const point = {
    name: station.name,
    lat: Number(station.lat),
    lon: Number(station.lon),
  };

  const key = viaPointKey(point);
  if (selectedViaPoints.some((v) => viaPointKey(v) === key)) {
    errorEl.textContent = "이미 추가된 경유지입니다.";
    return;
  }

  selectedViaPoints.push(point);
  errorEl.textContent = `경유지 추가: ${point.name}`;
  renderViaList();
  await search();
}

/**
 * renderNationwideRef: internal helper.
 */
function renderNationwideRef(ref) {
  if (!ref) {
    nationwideRefEl.innerHTML = `<div class="ref-title">전국 최저가(휘발유) 참조</div><div class="ref-empty">조회 불가</div>`;
    return;
  }
  nationwideRefEl.innerHTML = `
    <div class="ref-title">전국 최저가(휘발유) 참조</div>
    <div class="ref-main">${ref.name} <span class="ref-price">${Number(ref.price).toLocaleString()}원</span></div>
    <div class="ref-sub">${ref.address || "주소 정보 없음"}</div>
  `;
}

/**
 * focusStationMarker: internal helper.
 */
function focusStationMarker(marker, lat, lon) {
  map.flyTo([lat, lon], 12, { duration: 0.8 });
  if (marker) marker.openPopup();
}

/**
 * renderRouteList: internal helper.
 */
function renderRouteList(stations) {
  listEl.innerHTML = "";
  if (!stations.length) {
    listEl.innerHTML = currentRestAreaOnly
      ? '<div class="meta">고속도로 휴게소 주유소 조건에서 결과가 없습니다.</div>'
      : '<div class="meta">경로 주변 주유소를 찾지 못했습니다.</div>';
    return;
  }

  const total = stations.length;
  const visibleStations = routeListExpanded ? stations : stations.slice(0, 5);

  visibleStations.forEach((s, idx) => {
    const rank = idx + 1;
    const item = document.createElement("div");
    item.className = "item";
    item.innerHTML = `
      <div class="row">
        <strong>${String(rank).padStart(2, "0")}. ${s.name}</strong>
        <span class="price">${s.price.toLocaleString()}원</span>
      </div>
      <div class="addr">${s.address}</div>
      <div class="meta">경로와 거리 ${s.distanceToRouteKm}km</div>
      <div class="item-actions">
        <button type="button" class="inline-btn" data-key="${s.key}">경유지 추가</button>
      </div>
    `;
    item.addEventListener("click", () => {
      const marker = routeStationMarkers.get(s.key);
      focusStationMarker(marker, s.lat, s.lon);
    });

    const addBtn = item.querySelector(".inline-btn");
    addBtn?.addEventListener("click", async (e) => {
      e.stopPropagation();
      await addViaPoint(s);
    });

    listEl.appendChild(item);
  });

  if (total > 5) {
    const toggleWrap = document.createElement("div");
    toggleWrap.className = "item-actions";
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "inline-btn";
    toggleBtn.textContent = routeListExpanded ? "접기" : `더보기 (${total - 5}개)`;
    toggleBtn.addEventListener("click", () => {
      routeListExpanded = !routeListExpanded;
      renderRouteList(stations);
    });
    toggleWrap.appendChild(toggleBtn);
    listEl.appendChild(toggleWrap);
  }
}

/**
 * renderNearbyList: internal helper.
 */
function renderNearbyList(el, stations, markerMap, originLabel) {
  el.innerHTML = "";
  if (!stations || !stations.length) {
    el.innerHTML = '<div class="meta">반경 20km 내 주유소 없음</div>';
    return;
  }

  stations.forEach((s, idx) => {
    const item = document.createElement("div");
    item.className = "item";
    item.innerHTML = `
      <div class="row">
        <strong>${String(idx + 1).padStart(2, "0")}. ${s.name}</strong>
        <span class="price">${s.price.toLocaleString()}원</span>
      </div>
      <div class="addr">${s.address}</div>
      <div class="meta">${originLabel} 기준 ${s.distanceFromCenterKm}km</div>
      <div class="item-actions">
        <button type="button" class="inline-btn" data-key="${s.key}">경유지 추가</button>
      </div>
    `;
    item.addEventListener("click", () => {
      const marker = markerMap.get(s.key);
      focusStationMarker(marker, s.lat, s.lon);
    });

    const addBtn = item.querySelector(".inline-btn");
    addBtn?.addEventListener("click", async (e) => {
      e.stopPropagation();
      await addViaPoint(s);
    });

    el.appendChild(item);
  });
}

/**
 * renderMap: internal helper.
 */
function renderMap(data) {
  clearLayers();

  routeLayer = L.polyline(data.route.geometry, {
    color: "#2f6fed",
    weight: 5,
    opacity: 0.85,
  }).addTo(map);

  startMarker = L.marker([data.from.lat, data.from.lon]).bindPopup(`출발: ${data.from.name}`).addTo(map);
  endMarker = L.marker([data.to.lat, data.to.lon]).bindPopup(`도착: ${data.to.name}`).addTo(map);

  (selectedViaPoints || []).forEach((v, idx) => {
    const key = viaPointKey(v);
    const marker = L.circleMarker([v.lat, v.lon], {
      radius: 7,
      color: "#0f4aa6",
      fillColor: "#77a7ff",
      fillOpacity: 0.9,
      weight: 2,
    })
      .bindPopup(`<b>경유지 ${idx + 1}. ${v.name}</b>`)
      .addTo(map);
    viaMarkers.set(key, marker);
  });

  data.stations.forEach((s, idx) => {
    const marker = L.circleMarker([s.lat, s.lon], {
      radius: 7,
      color: "#e86a33",
      fillColor: "#ff9966",
      fillOpacity: 0.9,
      weight: 2,
    })
      .bindPopup(`<b>${idx + 1}. ${s.name}</b><br/>${s.price.toLocaleString()}원<br/>${s.address}`)
      .addTo(map);
    routeStationMarkers.set(s.key, marker);
  });

  (data.nearby?.fromStations || []).forEach((s, idx) => {
    const marker = L.circleMarker([s.lat, s.lon], {
      radius: 6,
      color: "#0d8a5f",
      fillColor: "#58d68d",
      fillOpacity: 0.8,
      weight: 2,
    })
      .bindPopup(`<b>출발지20km ${idx + 1}. ${s.name}</b><br/>${s.price.toLocaleString()}원<br/>${s.address}`)
      .addTo(map);
    fromNearbyMarkers.set(s.key, marker);
  });

  (data.nearby?.toStations || []).forEach((s, idx) => {
    const marker = L.circleMarker([s.lat, s.lon], {
      radius: 6,
      color: "#7d3c98",
      fillColor: "#c39bd3",
      fillOpacity: 0.8,
      weight: 2,
    })
      .bindPopup(`<b>도착지20km ${idx + 1}. ${s.name}</b><br/>${s.price.toLocaleString()}원<br/>${s.address}`)
      .addTo(map);
    toNearbyMarkers.set(s.key, marker);
  });

  map.fitBounds(routeLayer.getBounds(), { padding: [20, 20] });
}

/**
 * debounce: internal helper.
 */
function debounce(fn, ms) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

/**
 * favoriteLabelById: internal helper.
 */
function favoriteLabelById(id) {
  return FAVORITE_DEFS.find((f) => f.id === id)?.label || "즐겨찾기";
}

/**
 * openAddressModalForField: internal helper.
 */
function openAddressModalForField(target) {
  modalState.type = "field";
  modalState.target = target;
  modalState.favoriteId = null;
  addrModalTitle.textContent = target === "from" ? "출발지 주소 검색" : "도착지 주소 검색";
  addrModal.hidden = false;
  addrResults.innerHTML = '<div class="addr-empty">검색어를 입력하세요.</div>';
  addrQuery.value = "";
  setTimeout(() => addrQuery.focus(), 0);
}

/**
 * openAddressModalForFavorite: internal helper.
 */
function openAddressModalForFavorite(favoriteId) {
  modalState.type = "favorite";
  modalState.favoriteId = favoriteId;
  modalState.target = null;
  addrModalTitle.textContent = `${favoriteLabelById(favoriteId)} 주소 등록`;
  addrModal.hidden = false;
  addrResults.innerHTML = '<div class="addr-empty">검색어를 입력하세요.</div>';
  addrQuery.value = "";
  setTimeout(() => addrQuery.focus(), 0);
}

/**
 * closeAddressModal: internal helper.
 */
function closeAddressModal() {
  addrModal.hidden = true;
}

/**
 * applyFavoriteTo: internal helper.
 */
function applyFavoriteTo(target, favoriteId) {
  const item = favorites[favoriteId];
  if (!item) {
    openAddressModalForFavorite(favoriteId);
    return;
  }

  if (target === "from") {
    fromInput.value = item.name;
    selectedAddress.from = item;
  } else {
    toInput.value = item.name;
    selectedAddress.to = item;
  }

  errorEl.textContent = `${favoriteLabelById(favoriteId)} 주소를 ${target === "from" ? "출발지" : "도착지"}로 적용했습니다.`;
}

/**
 * renderFavorites: internal helper.
 */
function renderFavorites() {
  favoriteGridEl.innerHTML = "";

  FAVORITE_DEFS.forEach((def) => {
    const item = favorites[def.id];
    const card = document.createElement("div");
    card.className = "favorite-card";
    card.innerHTML = `
      <div class="favorite-label">${def.label}</div>
      <div class="favorite-addr">${item ? item.name : "주소 미등록"}</div>
      <div class="favorite-actions">
        <button type="button" class="fav-set">${item ? "주소 변경" : "주소 등록"}</button>
        <button type="button" class="fav-apply" ${item ? "" : "disabled"}>출발지</button>
        <button type="button" class="fav-apply" ${item ? "" : "disabled"}>도착지</button>
        <button type="button" class="fav-remove" ${item ? "" : "disabled"}>삭제</button>
      </div>
    `;

    const [setBtn, fromBtn, toBtn, removeBtn] = card.querySelectorAll("button");
    setBtn?.addEventListener("click", () => openAddressModalForFavorite(def.id));
    fromBtn?.addEventListener("click", () => applyFavoriteTo("from", def.id));
    toBtn?.addEventListener("click", () => applyFavoriteTo("to", def.id));
    removeBtn?.addEventListener("click", () => {
      const removed = favorites[def.id];
      favorites[def.id] = null;
      saveFavorites();
      if (removed && selectedAddress.from?.name === removed.name) selectedAddress.from = null;
      if (removed && selectedAddress.to?.name === removed.name) selectedAddress.to = null;
      renderFavorites();
      errorEl.textContent = `${def.label} 즐겨찾기를 삭제했습니다.`;
    });

    favoriteGridEl.appendChild(card);
  });
}

/**
 * lookupAddress: internal async helper.
 */
async function lookupAddress(q) {
  const params = new URLSearchParams({ q });
  const res = await fetch(`/api/address-search?${params.toString()}`);
  const data = await res.json();
  if (!res.ok) return [];
  return Array.isArray(data.items) ? data.items : [];
}

/**
 * renderModalResults: internal helper.
 */
function renderModalResults(items) {
  if (!items.length) {
    addrResults.innerHTML = '<div class="addr-empty">검색 결과가 없습니다.</div>';
    return;
  }

  addrResults.innerHTML = "";
  items.forEach((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "addr-result-item";
    btn.textContent = item.name;
    btn.addEventListener("click", () => {
      if (modalState.type === "favorite" && modalState.favoriteId) {
        favorites[modalState.favoriteId] = item;
        saveFavorites();
        renderFavorites();
        errorEl.textContent = `${favoriteLabelById(modalState.favoriteId)} 주소가 등록되었습니다.`;
      } else if (modalState.target === "from") {
        fromInput.value = item.name;
        selectedAddress.from = item;
      } else {
        toInput.value = item.name;
        selectedAddress.to = item;
      }
      closeAddressModal();
    });
    addrResults.appendChild(btn);
  });
}

const debouncedModalLookup = debounce(async () => {
  const q = addrQuery.value.trim();
  if (q.length < 2) {
    addrResults.innerHTML = '<div class="addr-empty">2글자 이상 입력하세요.</div>';
    return;
  }
  addrResults.innerHTML = '<div class="addr-empty">검색 중...</div>';
  const items = await lookupAddress(q);
  renderModalResults(items);
}, 250);

/**
 * search: internal async helper.
 */
async function search() {
  const from = fromInput.value.trim();
  const to = toInput.value.trim();
  if (!from || !to) return;

  errorEl.textContent = "";
  metaEl.textContent = ROUTE_META_TIMEOUT_TEXT;
  searchBtn.disabled = true;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROUTE_REQUEST_TIMEOUT_MS);

  try {
    const params = new URLSearchParams({ from, to });

    if (selectedAddress.from && selectedAddress.from.name === from) {
      params.set("fromLat", String(selectedAddress.from.lat));
      params.set("fromLon", String(selectedAddress.from.lon));
    }

    if (selectedAddress.to && selectedAddress.to.name === to) {
      params.set("toLat", String(selectedAddress.to.lat));
      params.set("toLon", String(selectedAddress.to.lon));
    }

    selectedViaPoints.forEach((v) => {
      params.append("viaName", v.name);
      params.append("viaLat", String(v.lat));
      params.append("viaLon", String(v.lon));
    });

    const res = await fetch(`/api/route-fuel?${params.toString()}`, { signal: controller.signal });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error || "조회 실패");

    currentRestAreaOnly = Boolean(data.debug?.restAreaOnly);
    const modeText = currentRestAreaOnly ? "고속도로 편도(출발→도착) 휴게소만" : "국도/일반도로 양방향";

    metaEl.textContent = `경로 거리 ${formatDistance(data.route.distanceM)} | 예상 시간 ${formatDuration(
      data.route.durationS
    )} | 모드 ${modeText} | 경로상 ${data.stations.length}개 | 출발지20km ${data.nearby?.fromStations?.length ?? 0}개 | 도착지20km ${data.nearby?.toStations?.length ?? 0}개 | 경유지 ${data.route?.viaPoints?.length ?? selectedViaPoints.length}개 반영 | 처리 ${Math.round((data.elapsedMs || 0) / 1000)}초`;

    if (data.modeNote) {
      errorEl.textContent = data.modeNote;
    }

    renderNationwideRef(data.nationwideLowest);
    renderMap(data);
    routeListExpanded = false;
    renderRouteList(data.stations);
    renderNearbyList(fromNearbyListEl, data.nearby?.fromStations || [], fromNearbyMarkers, "출발지");
    renderNearbyList(toNearbyListEl, data.nearby?.toStations || [], toNearbyMarkers, "도착지");
  } catch (err) {
    errorEl.textContent = err.name === "AbortError"
      ? "요청 시간이 초과되었습니다(최대 120초). 잠시 후 다시 시도해주세요."
      : err.message;
    metaEl.textContent = "";
  } finally {
    clearTimeout(timer);
    searchBtn.disabled = false;
  }
}

fromInput.addEventListener("click", () => openAddressModalForField("from"));
toInput.addEventListener("click", () => openAddressModalForField("to"));

clearViaBtn.addEventListener("click", async () => {
  selectedViaPoints.splice(0, selectedViaPoints.length);
  errorEl.textContent = "경유지를 초기화했습니다.";
  renderViaList();
  await search();
});

addrQuery.addEventListener("input", debouncedModalLookup);
addrModalClose.addEventListener("click", closeAddressModal);
addrModalBackdrop.addEventListener("click", closeAddressModal);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !addrModal.hidden) closeAddressModal();
});

searchBtn.addEventListener("click", search);

renderFavorites();
renderViaList();













