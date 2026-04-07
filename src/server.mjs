/**
 * File: src/server.mjs
 * Purpose: Project core logic with inline documentation.
 */

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDotEnv } from "./lib/env.mjs";
import { initDb, saveSearchResult, dbStatus } from "./db.mjs";
import {
  geocodePlace,
  fetchRoute,
  findCheapestStationsAlongRoute,
  getNationwideLowestReference,
  searchAddresses,
  findNearbyStationsAroundPoint,
} from "./lib/route_fuel_service.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const publicDir = path.resolve(rootDir, "public");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};
const ROUTE_TIMEOUT_MS = Math.max(30000, Number(process.env.ROUTE_TIMEOUT_MS || 120000));

/**
 * sendJson: internal helper.
 */
function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}
/**
 * serveStatic: internal async helper.
 */
async function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  const reqPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const safePath = path.normalize(reqPath).replace(/^([.][.][/\\])+/, "");
  const filePath = path.join(publicDir, safePath);

  if (!filePath.startsWith(publicDir)) {
    sendJson(res, 403, { error: "forbidden" });
    return;
  }

  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: "not found" });
  }
}

/**
 * withTimeout: internal helper.
 */
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`서버 처리 시간이 초과되었습니다 (${ms / 1000}s)`)), ms)
    ),
  ]);
}

/**
 * splitKeys: internal helper.
 */
function splitKeys(raw) {
  return String(raw || "")
    .split(/[;,\n\s]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * resolveOpinetKeys: internal helper.
 */
function resolveOpinetKeys() {
  const primaryKeys = splitKeys(process.env.OPINET_API_KEY || "");
  const listKeys = splitKeys(process.env.OPINET_API_KEYS || "");

  const numbered = [];
  const portalNumbered = [];
  for (let i = 1; i <= 9; i += 1) {
    numbered.push(...splitKeys(process.env[`OPINET_API_KEY_${i}`] || ""));
    portalNumbered.push(...splitKeys(process.env[`OPINET_PORTAL_${i}_API_KEY`] || ""));
  }

  return [...new Set([...primaryKeys, ...listKeys, ...numbered, ...portalNumbered])];
}

/**
 * parseOptionalCoord: internal helper.
 */
function parseOptionalCoord(url, prefix) {
  const latRaw = url.searchParams.get(`${prefix}Lat`);
  const lonRaw = url.searchParams.get(`${prefix}Lon`);
  if (latRaw === null || lonRaw === null) return null;

  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

/**
 * parseViaPoints: internal helper.
 */
function parseViaPoints(url) {
  const names = url.searchParams.getAll("viaName");
  const lats = url.searchParams.getAll("viaLat");
  const lons = url.searchParams.getAll("viaLon");
  const count = Math.min(names.length, lats.length, lons.length);

  const points = [];
  for (let i = 0; i < count; i += 1) {
    const lat = Number(lats[i]);
    const lon = Number(lons[i]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    points.push({
      name: String(names[i] || "경유지").trim() || `경유지${i + 1}`,
      lat,
      lon,
    });
  }

  return points;
}

/**
 * handleAddressSearch: internal async helper.
 */
async function handleAddressSearch(req, res) {
  const url = new URL(req.url, "http://localhost");
  const q = (url.searchParams.get("q") || "").trim();
  if (q.length < 2) {
    sendJson(res, 200, { items: [] });
    return;
  }

  try {
    const items = await searchAddresses(q, 10);
    sendJson(res, 200, { items });
  } catch (err) {
    sendJson(res, 500, { error: err.message || "주소 검색 실패" });
  }
}
/**
 * handleRouteFuel: internal async helper.
 */
async function handleRouteFuel(req, res) {
  const started = Date.now();
  const url = new URL(req.url, "http://localhost");
  const from = (url.searchParams.get("from") || "").trim();
  const to = (url.searchParams.get("to") || "").trim();

  if (!from || !to) {
    sendJson(res, 400, { error: "from/to 파라미터가 필요합니다." });
    return;
  }

  const apiKeys = resolveOpinetKeys();
  if (!apiKeys.length) {
    sendJson(res, 500, { error: "OPINET_API_KEY/OPINET_API_KEYS 또는 OPINET_PORTAL_n_API_KEY가 설정되지 않았습니다." });
    return;
  }

  try {
    const payload = await withTimeout(
      (async () => {
        const fromCoord = parseOptionalCoord(url, "from");
        const toCoord = parseOptionalCoord(url, "to");
        const viaPoints = parseViaPoints(url);

        const [fromPointResolved, toPointResolved, nationwideLowest] = await Promise.all([
          fromCoord ? Promise.resolve({ name: from, lat: fromCoord.lat, lon: fromCoord.lon }) : geocodePlace(from),
          toCoord ? Promise.resolve({ name: to, lat: toCoord.lat, lon: toCoord.lon }) : geocodePlace(to),
          getNationwideLowestReference(apiKeys),
        ]);

        const route = await fetchRoute(fromPointResolved, toPointResolved, viaPoints);
        const restAreaOnly = route.isHighway;

        let fuelResult = await findCheapestStationsAlongRoute({
          apiKeys,
          routePoints: route.points,
          restAreaOnly,
          directionalHighwayOnly: route.isHighway,
          radiusM: 3000,
          sampleStepKm: 20,
          topN: 20,
          maxSamplePoints: 40,
          concurrency: 6,
        });

        let modeNote = null;
        if (route.isHighway && fuelResult.stations.length === 0) {
          const fallbackResult = await findCheapestStationsAlongRoute({
            apiKeys,
            routePoints: route.points,
            restAreaOnly: false,
            directionalHighwayOnly: true,
            radiusM: 3000,
            sampleStepKm: 20,
            topN: 20,
            maxSamplePoints: 40,
            concurrency: 6,
          });

          if (fallbackResult.stations.length > 0) {
            fuelResult = fallbackResult;
            modeNote = "휴게소 주유소가 없어 진행방향 일반 주유소로 대체 표시";
          }
        }

        const [fromNearby, toNearby] = await Promise.all([
          findNearbyStationsAroundPoint({ apiKeys, center: fromPointResolved, radiusM: 20000, topN: 10 }),
          findNearbyStationsAroundPoint({ apiKeys, center: toPointResolved, radiusM: 20000, topN: 10 }),
        ]);

        return {
          from: fromPointResolved,
          to: toPointResolved,
          route: {
            distanceM: route.distanceM,
            durationS: route.durationS,
            geometry: route.geometry,
            isHighway: route.isHighway,
            viaPoints: route.viaPoints || [],
          },
          stations: fuelResult.stations,
          nearby: {
            fromRadiusM: 20000,
            toRadiusM: 20000,
            fromStations: fromNearby,
            toStations: toNearby,
            debug: { fromCount: fromNearby.length, toCount: toNearby.length },
          },
          nationwideLowest,
          debug: fuelResult.debug,
          modeNote,
          elapsedMs: Date.now() - started,
        };
      })(),
      ROUTE_TIMEOUT_MS
    );

    try {
      await saveSearchResult({ fromInput: from, toInput: to, payload });
    } catch (dbErr) {
      console.warn("[DB] save failed:", dbErr.message);
    }

    sendJson(res, 200, payload);
  } catch (err) {
    sendJson(res, 500, {
      error: err.message || "조회 중 오류",
      elapsedMs: Date.now() - started,
    });
  }
}

/**
 * main: internal async helper.
 */
async function main() {
  await loadDotEnv(path.resolve(rootDir, ".env"));

  try {
    const info = await initDb();
    console.log(`[DB] enabled=${info.enabled}`);
  } catch (err) {
    console.warn("[DB] init failed, continuing without DB:", err.message);
  }

  const port = Number(process.env.PORT || 3000);
  const server = http.createServer(async (req, res) => {
    if (!req.url) {
      sendJson(res, 400, { error: "bad request" });
      return;
    }

    const url = new URL(req.url, "http://localhost");

    if (req.method === "GET" && url.pathname === "/api/address-search") {
      await handleAddressSearch(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/route-fuel") {
      await handleRouteFuel(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/health") {
      sendJson(res, 200, { ok: true, db: dbStatus() });
      return;
    }

    if (req.method === "GET") {
      await serveStatic(req, res);
      return;
    }

    sendJson(res, 405, { error: "method not allowed" });
  });

  server.listen(port, () => {
    console.log(`Server running: http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});






















