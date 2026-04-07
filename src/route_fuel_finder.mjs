/**
 * File: src/route_fuel_finder.mjs
 * Purpose: Project core logic with inline documentation.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { OpinetClient } from "./opinet_client.mjs";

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
 * parseArgs: internal helper.
 */
function parseArgs(argv) {
  const args = {
    routes: "config/routes.json",
    route: "gunsan_gyeongju_expressway",
    top: 10,
    radiusM: 3000,
    sampleStepKm: 15,
    output: "output/cheapest_stations.json",
    help: false,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];

    if (token === "--routes") {
      args.routes = next;
      i += 1;
    } else if (token === "--route") {
      args.route = next;
      i += 1;
    } else if (token === "--top") {
      args.top = Number(next);
      i += 1;
    } else if (token === "--radius-m") {
      args.radiusM = Number(next);
      i += 1;
    } else if (token === "--sample-step-km") {
      args.sampleStepKm = Number(next);
      i += 1;
    } else if (token === "--output") {
      args.output = next;
      i += 1;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    }
  }

  return args;
}

/**
 * printHelp: internal helper.
 */
function printHelp() {
  console.log(`Usage:
  node src/route_fuel_finder.mjs [options]

Options:
  --routes <path>           Route config JSON path
  --route <name>            Route name in JSON (default: gunsan_gyeongju_expressway)
  --top <n>                 Number of cheapest stations (default: 10)
  --radius-m <meters>       Search radius per sampled point (default: 3000)
  --sample-step-km <km>     Sampling step along route (default: 15)
  --output <path>           Output JSON path
  -h, --help                Show help`);
}

/**
 * loadDotEnv: internal async helper.
 */
async function loadDotEnv(envPath = ".env") {
  const absPath = path.resolve(envPath);
  let raw = "";
  try {
    raw = await fs.readFile(absPath, "utf8");
  } catch {
    return;
  }

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const idx = trimmed.indexOf("=");
    if (idx <= 0) continue;

    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

/**
 * findCheapestOnRoute: internal async helper.
 */
async function findCheapestOnRoute(client, routePoints, radiusM, sampleStepKm, topN) {
  const sampled = interpolatePoints(routePoints, sampleStepKm);
  const stations = new Map();

  for (const pt of sampled) {
    const rows = await client.aroundAll({
      x: pt.lon,
      y: pt.lat,
      radiusM,
      prodcd: "B027",
      sort: 1,
    });

    for (const st of rows) {
      const key = stationKey(st);
      const price = parsePrice(st.PRICE);
      const lat = Number(st.GIS_Y_COOR || 0);
      const lon = Number(st.GIS_X_COOR || 0);
      if (!lat || !lon) continue;

      const distKm = nearestRouteDistanceKm(lat, lon, sampled);
      const prev = stations.get(key);

      if (!prev || price < prev.price) {
        stations.set(key, {
          name: st.OS_NM ?? "",
          brand: st.POLL_DIV_CO ?? "",
          address: st.VAN_ADR ?? "",
          station_id: st.UNI_ID || st.GSID || null,
          price,
          lat,
          lon,
          distance_to_route_km: Number(distKm.toFixed(2)),
        });
      }
    }
  }

  return [...stations.values()]
    .filter((s) => s.price < Number.MAX_SAFE_INTEGER)
    .sort((a, b) => {
      if (a.price !== b.price) return a.price - b.price;
      if (a.distance_to_route_km !== b.distance_to_route_km) {
        return a.distance_to_route_km - b.distance_to_route_km;
      }
      return a.name.localeCompare(b.name, "ko");
    })
    .slice(0, topN);
}

/**
 * main: internal async helper.
 */
async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    printHelp();
    return;
  }

  await loadDotEnv(".env");

  const apiKey = (process.env.OPINET_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("OPINET_API_KEY is required (.env or environment variable)");
  }

  const raw = await fs.readFile(args.routes, "utf8");
  const cfg = JSON.parse(raw.replace(/^\uFEFF/, ""));
  const routeDef = cfg?.routes?.[args.route];

  if (!routeDef) {
    const available = Object.keys(cfg?.routes || {}).join(", ");
    throw new Error(`Route '${args.route}' not found. Available: ${available}`);
  }

  const routePoints = routeDef.points.map(([lat, lon]) => new Point(lat, lon));
  const client = new OpinetClient(apiKey);

  const result = await findCheapestOnRoute(
    client,
    routePoints,
    args.radiusM,
    args.sampleStepKm,
    args.top
  );

  const now = new Date().toISOString();
  console.log(`[${now}] Route: ${args.route}`);
  result.forEach((row, idx) => {
    console.log(
      `${String(idx + 1).padStart(2, "0")}. ${row.name} | ${row.price}원 | ${row.distance_to_route_km}km | ${row.address}`
    );
  });

  const outputPayload = {
    route: args.route,
    generated_at: now,
    count: result.length,
    stations: result,
  };

  const outPath = path.resolve(args.output);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, `${JSON.stringify(outputPayload, null, 2)}\n`, "utf8");
  console.log(`\nSaved: ${outPath}`);
}

main().catch((err) => {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
});



