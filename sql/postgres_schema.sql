CREATE TABLE IF NOT EXISTS route_searches (
  id BIGSERIAL PRIMARY KEY,
  from_text TEXT NOT NULL,
  to_text TEXT NOT NULL,
  from_lat DOUBLE PRECISION NOT NULL,
  from_lon DOUBLE PRECISION NOT NULL,
  to_lat DOUBLE PRECISION NOT NULL,
  to_lon DOUBLE PRECISION NOT NULL,
  route_distance_m DOUBLE PRECISION,
  route_duration_s DOUBLE PRECISION,
  is_highway BOOLEAN NOT NULL DEFAULT FALSE,
  mode_note TEXT,
  elapsed_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS route_search_stations (
  id BIGSERIAL PRIMARY KEY,
  search_id BIGINT NOT NULL REFERENCES route_searches(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  rank_no INTEGER NOT NULL,
  station_key TEXT,
  station_name TEXT,
  brand TEXT,
  address TEXT,
  price INTEGER,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  distance_km DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (scope IN ('route', 'from20km', 'to20km'))
);

CREATE INDEX IF NOT EXISTS idx_route_searches_created_at
  ON route_searches(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_route_search_stations_search_id
  ON route_search_stations(search_id);
