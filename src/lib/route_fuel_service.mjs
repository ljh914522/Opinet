/**
 * File: src/lib/route_fuel_service.mjs
 * Purpose: Project core logic with inline documentation.
 */

import proj4 from "proj4";
import { OpinetClient } from "../opinet_client.mjs";

const WGS84 = "EPSG:4326";
const TM128 = "+proj=tmerc +lat_0=38 +lon_0=128 +k=0.9999 +x_0=400000 +y_0=600000 +ellps=bessel +towgs84=-146.43,507.89,681.46 +units=m +no_defs";

class Point {
  constructor(lat, lon) {
    this.lat = Number(lat);
    this.lon = Number(lon);
  }
}

/**
 * haversineKm: internal helper.
 */
function haversineKm(a, b) {
  const r = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

/**
 * interpolatePoints: internal helper.
 */
function interpolatePoints(routePoints, stepKm) {
  if (routePoints.length < 2) return routePoints;

  const sampled = [routePoints[0]];
  for (let i = 0; i < routePoints.length - 1; i += 1) {
    const start = routePoints[i];
    const end = routePoints[i + 1];
    const segDist = haversineKm(start, end);
    if (segDist === 0) continue;

    const steps = Math.max(1, Math.floor(segDist / stepKm));
    for (let k = 1; k <= steps; k += 1) {
      const t = k / steps;
      sampled.push(
        new Point(
          start.lat + (end.lat - start.lat) * t,
          start.lon + (end.lon - start.lon) * t
        )
      );
    }
  }

  return sampled;
}

/**
 * parsePrice: internal helper.
 */
function parsePrice(raw) {
  const s = String(raw ?? "").replaceAll(",", "").trim();
  if (!s || s === "-" || s === "0") return Number.MAX_SAFE_INTEGER;
  const n = Number(s);
  if (Number.isNaN(n)) return Number.MAX_SAFE_INTEGER;
  return Math.round(n);
}

/**
 * stationKey: internal helper.
 */
function stationKey(st) {
  return st.UNI_ID || st.GSID || `${st.OS_NM ?? ""}|${st.VAN_ADR ?? ""}`;
}

/**
 * stationId: internal helper.
 */
function stationId(st) {
  return st.UNI_ID || st.GSID || null;
}

/**
 * wgsToTm128: internal helper.
 */
function wgsToTm128(lon, lat) {
  const [x, y] = proj4(WGS84, TM128, [lon, lat]);
  return { x, y };
}

/**
 * normalizeStationCoords: internal helper.
 */
function normalizeStationCoords(rawX, rawY, fallbackLon, fallbackLat) {
  const x = Number(rawX || 0);
  const y = Number(rawY || 0);

  if (x && y) {
    if (Math.abs(x) <= 180 && Math.abs(y) <= 90) {
      return { lon: x, lat: y };
    }
    if (Math.abs(x) <= 90 && Math.abs(y) <= 180) {
      return { lon: y, lat: x };
    }

    try {
      const [lon, lat] = proj4(TM128, WGS84, [x, y]);
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        return { lon, lat };
      }
    } catch {
      // ignore
    }
  }

  const lon = Number(fallbackLon || 0);
  const lat = Number(fallbackLat || 0);
  if (lon && lat) return { lon, lat };
  return { lon: 0, lat: 0 };
}

/**
 * pickGasolinePrice: internal helper.
 */
function pickGasolinePrice(primary, detail) {
  const candidates = [primary?.PRICE, primary?.B027, detail?.PRICE, detail?.B027, detail?.b027];
  let best = Number.MAX_SAFE_INTEGER;
  for (const c of candidates) {
    const p = parsePrice(c);
    if (p < best) best = p;
  }
  return best;
}

/**
 * nearestRouteDistanceKm: internal helper.
 */
function nearestRouteDistanceKm(stLat, stLon, sampled) {
  const p = new Point(stLat, stLon);
  let best = Number.POSITIVE_INFINITY;
  for (const rp of sampled) {
    const d = haversineKm(p, rp);
    if (d < best) best = d;
  }
  return best;
}

/**
 * toLocalMeters: internal helper.
 */
function toLocalMeters(lat, lon, refLat) {
  const latRad = (refLat * Math.PI) / 180;
  return {
    x: lon * 111320 * Math.cos(latRad),
    y: lat * 110540,
  };
}

/**
 * nearestSegmentAnalysis: internal helper.
 */
function nearestSegmentAnalysis(stLat, stLon, routePoints) {
  if (!routePoints || routePoints.length < 2) {
    return { cross: 0, perpKm: Number.POSITIVE_INFINITY };
  }

  const refLat = routePoints.reduce((acc, p) => acc + p.lat, 0) / Math.max(1, routePoints.length);
  const p = toLocalMeters(stLat, stLon, refLat);

  let bestPerpM = Number.POSITIVE_INFINITY;
  let bestCross = 0;

  for (let i = 0; i < routePoints.length - 1; i += 1) {
    const a = toLocalMeters(routePoints[i].lat, routePoints[i].lon, refLat);
    const b = toLocalMeters(routePoints[i + 1].lat, routePoints[i + 1].lon, refLat);

    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const wx = p.x - a.x;
    const wy = p.y - a.y;

    const len2 = vx * vx + vy * vy;
    if (len2 === 0) continue;

    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2));
    const projX = a.x + vx * t;
    const projY = a.y + vy * t;
    const dx = p.x - projX;
    const dy = p.y - projY;
    const perpM = Math.sqrt(dx * dx + dy * dy);

    if (perpM < bestPerpM) {
      bestPerpM = perpM;
      bestCross = vx * wy - vy * wx;
    }
  }

  return { cross: bestCross, perpKm: bestPerpM / 1000 };
}

/**
 * isReachableInDirectionOnHighway: internal helper.
 */
function isReachableInDirectionOnHighway(station, routePoints) {
  const analysis = nearestSegmentAnalysis(station.lat, station.lon, routePoints);
  if (analysis.perpKm <= 0.05) return true;
  return analysis.cross <= 0;
}

/**
 * detectHighwayRoute: internal helper.
 */
function detectHighwayRoute(routeJson) {
  const patterns = [/고속도로/i, /expressway/i, /hwy/i, /interstate/i];
  for (const leg of routeJson?.routes?.[0]?.legs || []) {
    for (const step of leg.steps || []) {
      const text = `${step.name || ""} ${step.ref || ""} ${step.destinations || ""}`;
      if (patterns.some((p) => p.test(text))) return true;
    }
  }
  return false;
}

/**
 * isRestAreaStation: internal helper.
 */
function isRestAreaStation(st) {
  const text = `${st?.name || ""} ${st?.address || ""} ${st?.brand || ""}`;
  if (/휴게소/.test(text)) return true;
  if (/RTX/i.test(String(st?.brand || ""))) return true;
  if (/고속도로/.test(text) && /주유/.test(text)) return true;
  return false;
}

/**
 * normalizeApiKeys: internal helper.
 */
function normalizeApiKeys(apiKeys) {
  const raw = Array.isArray(apiKeys) ? apiKeys : [apiKeys];
  return [...new Set(raw.map((k) => String(k || "").trim()).filter(Boolean))];
}

/**
 * createOpinetClients: internal helper.
 */
function createOpinetClients(apiKeys, timeoutMs = 8000) {
  return normalizeApiKeys(apiKeys).map((k) => new OpinetClient(k, timeoutMs));
}

/**
 * withClientFallback: internal async helper.
 */
async function withClientFallback(clients, worker) {
  let lastErr = null;
  for (const client of clients) {
    try {
      return await worker(client);
    } catch (err) {
      lastErr = err;
    }
  }

  if (lastErr) throw lastErr;
  throw new Error("사용 가능한 OPINET API 키가 없습니다.");
}

/**
 * detailByIdBestEffort: internal async helper.
 */
async function detailByIdBestEffort(clients, stationId) {
  try {
    return await withClientFallback(clients, (client) => client.detailById(stationId));
  } catch {
    return null;
  }
}


/**
 * aroundAllBestEffort: internal async helper.
 */
async function aroundAllBestEffort(clients, point, radiusM = 3000) {
  const tm = wgsToTm128(point.lon, point.lat);
  const variants = [
    { x: tm.x, y: tm.y, label: "tm" },
    { x: point.lon, y: point.lat, label: "wgs_lon_lat" },
    { x: point.lat, y: point.lon, label: "wgs_lat_lon" },
  ];

  let best = [];

  for (const client of clients) {
    for (const v of variants) {
      try {
        const rows = await client.aroundAll({
          x: v.x,
          y: v.y,
          radiusM,
          prodcd: "B027",
          sort: 1,
        });

        if (Array.isArray(rows) && rows.length > best.length) {
          best = rows;
        }
      } catch {
        // ignore and try next key/variant
      }
    }

    if (best.length > 0) {
      break;
    }
  }

  return best;
}

/**
 * fetchJsonWithTimeout: internal async helper.
 */
async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) { const host = (() => { try { return new URL(url).hostname; } catch { return "unknown-host"; } })(); throw new Error(`HTTP ${res.status} @ ${host}`); }
    return await res.json();
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`요청 시간 초과 (${Math.round(timeoutMs / 1000)}s)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * parallelMap: internal async helper.
 */
async function parallelMap(items, concurrency, worker) {
  const results = [];
  let index = 0;
  async function runWorker() {
    while (index < items.length) {
      const current = index;
      index += 1;
      try {
        results[current] = await worker(items[current], current);
      } catch (err) {
        results[current] = { ok: false, error: err };
      }
    }
  }
  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: count }, runWorker));
  return results;
}

/**
 * geocodePlace: exported async routine.
 */
export async function geocodePlace(query) {
  const params = new URLSearchParams({ q: query, format: "jsonv2", limit: "1" });
  const data = await fetchJsonWithTimeout(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    {
      headers: {
        "User-Agent": "opinet-route-ui/1.0",
        "Accept-Language": "ko",
      },
    },
    10000
  );

  if (!Array.isArray(data) || data.length === 0) {
    throw new Error(`주소를 찾지 못했습니다: ${query}`);
  }

  return {
    name: data[0].display_name,
    lat: Number(data[0].lat),
    lon: Number(data[0].lon),
  };
}

/**
 * searchAddresses: exported async routine.
 */
export async function searchAddresses(query, limit = 5) {
  const q = String(query || "").trim();
  if (q.length < 2) return [];

  const params = new URLSearchParams({
    q,
    format: "jsonv2",
    limit: String(limit),
    addressdetails: "1",
    countrycodes: "kr",
  });

  const data = await fetchJsonWithTimeout(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`,
    {
      headers: {
        "User-Agent": "opinet-route-ui/1.0",
        "Accept-Language": "ko",
      },
    },
    10000
  );

  if (!Array.isArray(data)) return [];

  return data.map((row) => ({
    name: row.display_name,
    lat: Number(row.lat),
    lon: Number(row.lon),
  }));
}

/**
 * fetchRoute: exported async routine.
 */
export async function fetchRoute(fromPoint, toPoint, viaPoints = []) {
  const waypoints = Array.isArray(viaPoints) ? viaPoints : [];
  const coordPoints = [fromPoint, ...waypoints, toPoint];
  const coord = coordPoints.map((p) => `${p.lon},${p.lat}`).join(";");
  const params = new URLSearchParams({
    overview: "full",
    geometries: "geojson",
    alternatives: "false",
    steps: "true",
  });

  const data = await fetchJsonWithTimeout(
    `https://router.project-osrm.org/route/v1/driving/${coord}?${params.toString()}`,
    {},
    10000
  );

  if (data.code !== "Ok" || !data.routes || data.routes.length === 0) {
    throw new Error("경로를 찾지 못했습니다.");
  }

  const route = data.routes[0];
  const points = route.geometry.coordinates.map(([lon, lat]) => new Point(lat, lon));

  return {
    distanceM: route.distance,
    durationS: route.duration,
    points,
    geometry: route.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
    isHighway: detectHighwayRoute(data),
    viaPoints: waypoints,
  };
}

/**
 * getNationwideLowestReference: exported async routine.
 */
export async function getNationwideLowestReference(apiKeys) {
  const clients = createOpinetClients(apiKeys, 8000);
  if (!clients.length) return null;

  let rows = [];
  for (const client of clients) {
    try {
      rows = await client.nationwideLowest({ prodcd: "B027", count: 20 });
      if (rows.length) break;
    } catch {
      // try next key
    }
  }

  if (!rows.length) return null;

  const best = rows
    .map((r) => ({
      name: r.OS_NM || "",
      brand: r.POLL_DIV_CO || r.POLL_DIV_CD || "",
      address: r.VAN_ADR || "",
      price: parsePrice(r.PRICE || r.B027),
      rawPrice: r.PRICE || r.B027 || "-",
    }))
    .filter((r) => r.price < Number.MAX_SAFE_INTEGER)
    .sort((a, b) => a.price - b.price)[0];

  return best || null;
}

/**
 * findCheapestStationsAlongRoute: exported async routine.
 */
export async function findCheapestStationsAlongRoute({
  apiKeys,
  apiKey,
  routePoints,
  restAreaOnly = false,
  directionalHighwayOnly = false,
  radiusM = 3000,
  sampleStepKm = 20,
  topN = 15,
  maxSamplePoints = 40,
  concurrency = 6,
}) {
  const clients = createOpinetClients(apiKeys || apiKey, 8000);
  if (!clients.length) throw new Error("OPINET API 키가 없습니다.");
  let sampled = interpolatePoints(routePoints, sampleStepKm);

  if (sampled.length > maxSamplePoints) {
    const step = sampled.length / maxSamplePoints;
    sampled = Array.from({ length: maxSamplePoints }, (_, i) => {
      const idx = Math.min(sampled.length - 1, Math.floor(i * step));
      return sampled[idx];
    });
  }

  const rowsByPoint = await parallelMap(sampled, concurrency, async (pt) => {
    const rows = await aroundAllBestEffort(clients, pt, radiusM);
    return { ok: true, rows };
  });

  let successCalls = 0;
  let failedCalls = 0;
  let firstError = null;

  const seedStations = new Map();
  for (const result of rowsByPoint) {
    if (!result || result.ok !== true) {
      failedCalls += 1;
      if (!firstError && result?.error) firstError = result.error;
      continue;
    }
    successCalls += 1;
    const rows = Array.isArray(result.rows) ? result.rows : [];
    for (const st of rows) {
      const key = stationKey(st);
      if (!seedStations.has(key)) seedStations.set(key, st);
    }
  }

  if (successCalls === 0 && failedCalls > 0) {
    const detail = firstError?.message ? ` (${firstError.message})` : "";
    throw new Error(`오피넷 주유소 조회가 모두 실패했습니다${detail}`);
  }

  const uniqueStations = [...seedStations.values()];
  const detailResults = await parallelMap(uniqueStations, 8, async (st) => {
    const id = stationId(st);
    if (!id) return { ok: true, detail: null };
    try {
      const detail = await detailByIdBestEffort(clients, id);
      return { ok: true, detail };
    } catch {
      return { ok: true, detail: null };
    }
  });

  const stations = new Map();
  let fallbackDetailUsed = 0;
  let filteredByDirection = 0;

  for (let i = 0; i < uniqueStations.length; i += 1) {
    const st = uniqueStations[i];
    const detail = detailResults[i]?.detail ?? null;

    const coords = normalizeStationCoords(
      st?.GIS_X_COOR ?? detail?.GIS_X_COOR,
      st?.GIS_Y_COOR ?? detail?.GIS_Y_COOR,
      st?.LON ?? detail?.LON,
      st?.LAT ?? detail?.LAT
    );

    const lat = coords.lat;
    const lon = coords.lon;
    if (!lat || !lon) continue;

    const price = pickGasolinePrice(st, detail);
    if (price >= Number.MAX_SAFE_INTEGER) continue;

    if (parsePrice(st?.PRICE) >= Number.MAX_SAFE_INTEGER && parsePrice(detail?.B027) < Number.MAX_SAFE_INTEGER) {
      fallbackDetailUsed += 1;
    }

    const candidate = {
      key: stationKey(st),
      name: st.OS_NM ?? detail?.OS_NM ?? "",
      brand: st.POLL_DIV_CO ?? detail?.POLL_DIV_CO ?? st.POLL_DIV_CD ?? detail?.POLL_DIV_CD ?? "",
      address: st.VAN_ADR ?? detail?.VAN_ADR ?? "",
      stationId: stationId(st),
      price,
      lat,
      lon,
      distanceToRouteKm: Number(nearestRouteDistanceKm(lat, lon, sampled).toFixed(2)),
    };

    if (restAreaOnly && !isRestAreaStation(candidate)) {
      continue;
    }

    if (directionalHighwayOnly && !isReachableInDirectionOnHighway(candidate, routePoints)) {
      filteredByDirection += 1;
      continue;
    }

    const prev = stations.get(candidate.key);
    if (!prev || candidate.price < prev.price) {
      stations.set(candidate.key, candidate);
    }
  }

  const sorted = [...stations.values()]
    .sort((a, b) => {
      if (a.price !== b.price) return a.price - b.price;
      if (a.distanceToRouteKm !== b.distanceToRouteKm) return a.distanceToRouteKm - b.distanceToRouteKm;
      return a.name.localeCompare(b.name, "ko");
    })
    .slice(0, topN);

  return {
    stations: sorted,
    debug: {
      sampledPoints: sampled.length,
      successCalls,
      failedCalls,
      seedStations: uniqueStations.length,
      detailFallbackUsed: fallbackDetailUsed,
      restAreaOnly,
      directionalHighwayOnly,
      filteredByDirection,
    },
  };
}

/**
 * findNearbyStationsAroundPoint: exported async routine.
 */
export async function findNearbyStationsAroundPoint({
  apiKeys,
  apiKey,
  center,
  radiusM = 20000,
  topN = 15,
}) {
  const clients = createOpinetClients(apiKeys || apiKey, 8000);
  if (!clients.length) throw new Error("OPINET API 키가 없습니다.");
  const rows = await aroundAllBestEffort(clients, center, radiusM);

  const unique = new Map();
  for (const st of rows) {
    const key = stationKey(st);
    if (!unique.has(key)) unique.set(key, st);
  }

  const baseRows = [...unique.values()];
  const detailResults = await parallelMap(baseRows, 8, async (st) => {
    const id = stationId(st);
    if (!id) return { ok: true, detail: null };
    try {
      const detail = await detailByIdBestEffort(clients, id);
      return { ok: true, detail };
    } catch {
      return { ok: true, detail: null };
    }
  });

  const stations = new Map();
  for (let i = 0; i < baseRows.length; i += 1) {
    const st = baseRows[i];
    const detail = detailResults[i]?.detail ?? null;

    const coords = normalizeStationCoords(
      st?.GIS_X_COOR ?? detail?.GIS_X_COOR,
      st?.GIS_Y_COOR ?? detail?.GIS_Y_COOR,
      st?.LON ?? detail?.LON,
      st?.LAT ?? detail?.LAT
    );

    const lat = coords.lat;
    const lon = coords.lon;
    if (!lat || !lon) continue;

    const price = pickGasolinePrice(st, detail);
    if (price >= Number.MAX_SAFE_INTEGER) continue;

    const key = stationKey(st);
    const distKm = haversineKm(new Point(center.lat, center.lon), new Point(lat, lon));

    const candidate = {
      key,
      name: st.OS_NM ?? detail?.OS_NM ?? "",
      brand: st.POLL_DIV_CO ?? detail?.POLL_DIV_CO ?? st.POLL_DIV_CD ?? detail?.POLL_DIV_CD ?? "",
      address: st.VAN_ADR ?? detail?.VAN_ADR ?? "",
      price,
      lat,
      lon,
      distanceFromCenterKm: Number(distKm.toFixed(2)),
    };

    const prev = stations.get(key);
    if (!prev || candidate.price < prev.price) {
      stations.set(key, candidate);
    }
  }

  return [...stations.values()]
    .sort((a, b) => {
      if (a.price !== b.price) return a.price - b.price;
      return a.distanceFromCenterKm - b.distanceFromCenterKm;
    })
    .slice(0, topN);
}



















