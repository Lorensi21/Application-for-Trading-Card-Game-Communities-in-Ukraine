-- Scanner quota: guests are counted once per IP forever (day = epoch), collectors once per UTC day.
CREATE TABLE IF NOT EXISTS scan_usage (
  actor_key VARCHAR(128) NOT NULL,
  usage_day DATE NOT NULL,
  scans INT NOT NULL DEFAULT 0 CHECK (scans >= 0),
  PRIMARY KEY (actor_key, usage_day)
);

-- Finished scan results by image hash, so a repeated photo costs no Gemini call and no quota.
CREATE TABLE IF NOT EXISTS scan_cache (
  image_hash CHAR(64) PRIMARY KEY,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS scan_cache_created_idx ON scan_cache (created_at);
