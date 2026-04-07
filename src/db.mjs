/**
 * File: src/db.mjs
 * Purpose: Project core logic with inline documentation.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let pool = null;
let enabled = false;

/**
 * resolveConnectionString: internal helper.
 */
function resolveConnectionString() {
  const pgDsn = (process.env.PG_DSN || "").trim();
  if (pgDsn) return pgDsn;

  const dbUrl = (process.env.DATABASE_URL || "").trim();
  if (dbUrl) return dbUrl;

  return "";
}

/**
 * hasDbConfig: internal helper.
 */
function hasDbConfig() {
  const conn = resolveConnectionString();
  if (conn) return true;

  const host = (process.env.PGHOST || "").trim();
  const db = (process.env.PGDATABASE || "").trim();
  const user = (process.env.PGUSER || "").trim();
  return Boolean(host && db && user);
}

/**
 * initDb: exported async routine.
 */
export async function initDb() {
  if (!hasDbConfig()) {
    enabled = false;
    return { enabled };
  }

  if (!pool) {
    const conn = resolveConnectionString();
    pool = new Pool({
      connectionString: conn || undefined,
      host: conn ? undefined : process.env.PGHOST || undefined,
      port: conn ? undefined : process.env.PGPORT ? Number(process.env.PGPORT) : undefined,
      database: conn ? undefined : process.env.PGDATABASE || undefined,
      user: conn ? undefined : process.env.PGUSER || undefined,
      password: conn ? undefined : process.env.PGPASSWORD || undefined,
      ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : undefined,
      max: 10,
    });
  }

  const schemaPath = path.resolve(__dirname, "..", "sql", "postgres_schema.sql");
  const schemaSql = (await fs.readFile(schemaPath, "utf8")).replace(/^\uFEFF/, "");
  await pool.query(schemaSql);

  enabled = true;
  return { enabled };
}

/**
 * normalizeStations: internal helper.
 */
function normalizeStations(scope, rows) {
  return (rows || []).map((s, idx) => ({
    scope,
    rankNo: idx + 1,
    stationKey: s.key || null,
    stationName: s.name || null,
    brand: s.brand || null,
    address: s.address || null,
    price: Number.isFinite(Number(s.price)) ? Number(s.price) : null,
    lat: Number.isFinite(Number(s.lat)) ? Number(s.lat) : null,
    lon: Number.isFinite(Number(s.lon)) ? Number(s.lon) : null,
    distanceKm: Number.isFinite(Number(s.distanceToRouteKm))
      ? Number(s.distanceToRouteKm)
      : Number.isFinite(Number(s.distanceFromCenterKm))
        ? Number(s.distanceFromCenterKm)
        : null,
  }));
}

/**
 * saveSearchResult: exported async routine.
 */
export async function saveSearchResult({ fromInput, toInput, payload }) {
  if (!enabled || !pool || !payload) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const searchInsert = await client.query(
      `INSERT INTO route_searches (
        from_text, to_text, from_lat, from_lon, to_lat, to_lon,
        route_distance_m, route_duration_s, is_highway, mode_note, elapsed_ms
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
      ) RETURNING id`,
      [
        fromInput,
        toInput,
        payload?.from?.lat ?? null,
        payload?.from?.lon ?? null,
        payload?.to?.lat ?? null,
        payload?.to?.lon ?? null,
        payload?.route?.distanceM ?? null,
        payload?.route?.durationS ?? null,
        Boolean(payload?.route?.isHighway),
        payload?.modeNote ?? null,
        payload?.elapsedMs ?? null,
      ]
    );

    const searchId = searchInsert.rows[0].id;

    const stationRows = [
      ...normalizeStations("route", payload?.stations),
      ...normalizeStations("from20km", payload?.nearby?.fromStations),
      ...normalizeStations("to20km", payload?.nearby?.toStations),
    ];

    for (const row of stationRows) {
      await client.query(
        `INSERT INTO route_search_stations (
          search_id, scope, rank_no, station_key, station_name, brand, address,
          price, lat, lon, distance_km
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
        )`,
        [
          searchId,
          row.scope,
          row.rankNo,
          row.stationKey,
          row.stationName,
          row.brand,
          row.address,
          row.price,
          row.lat,
          row.lon,
          row.distanceKm,
        ]
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * dbStatus: exported routine.
 */
export function dbStatus() {
  return { enabled };
}


