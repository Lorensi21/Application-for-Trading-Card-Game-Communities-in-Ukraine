-- Derived cache of each Card's two newest PriceHistory points (Card.getLatestPriceUAH, PriceHistory./priceChangePercent).
-- Catalog, listing, portfolio and report queries join this instead of probing price_history once per card: for the
-- 126k-card catalog that probe took 16 s on Azure's B1ms tier. Triggers on price_history keep it exact in the same
-- transaction, so it is never edited directly.
CREATE TABLE IF NOT EXISTS card_latest_prices (
  card_id VARCHAR(64) PRIMARY KEY REFERENCES cards(card_id) ON DELETE CASCADE,
  latest_price_uah NUMERIC(12,2) NOT NULL,
  previous_price_uah NUMERIC(12,2),
  latest_recorded_at TIMESTAMPTZ NOT NULL
);

INSERT INTO card_latest_prices (card_id, latest_price_uah, previous_price_uah, latest_recorded_at)
SELECT c.card_id, lp.latest_price_uah, lp.previous_price_uah, lp.latest_recorded_at
FROM cards c
CROSS JOIN LATERAL (
  SELECT
    MAX(price_uah) FILTER (WHERE rn = 1) AS latest_price_uah,
    MAX(price_uah) FILTER (WHERE rn = 2) AS previous_price_uah,
    MAX(recorded_at) AS latest_recorded_at
  FROM (
    SELECT price_uah, recorded_at, ROW_NUMBER() OVER (ORDER BY recorded_at DESC) AS rn
    FROM (
      SELECT price_uah, recorded_at FROM price_history ph
      WHERE ph.card_id = c.card_id
      ORDER BY recorded_at DESC
      LIMIT 2
    ) last_two
  ) ranked
) lp
WHERE lp.latest_recorded_at IS NOT NULL
ON CONFLICT (card_id) DO NOTHING;

-- Statement-level: one recompute per touched card per statement, so batch price syncs stay a single set-based pass.
CREATE OR REPLACE FUNCTION refresh_card_latest_prices() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  WITH touched AS (
    SELECT DISTINCT card_id FROM changed_rows
  ),
  fresh AS (
    SELECT t.card_id, lp.latest_price_uah, lp.previous_price_uah, lp.latest_recorded_at
    FROM touched t
    CROSS JOIN LATERAL (
      SELECT
        MAX(price_uah) FILTER (WHERE rn = 1) AS latest_price_uah,
        MAX(price_uah) FILTER (WHERE rn = 2) AS previous_price_uah,
        MAX(recorded_at) AS latest_recorded_at
      FROM (
        SELECT price_uah, recorded_at, ROW_NUMBER() OVER (ORDER BY recorded_at DESC) AS rn
        FROM (
          SELECT price_uah, recorded_at FROM price_history ph
          WHERE ph.card_id = t.card_id
          ORDER BY recorded_at DESC
          LIMIT 2
        ) last_two
      ) ranked
    ) lp
  ),
  emptied AS (
    DELETE FROM card_latest_prices clp
    USING fresh f
    WHERE clp.card_id = f.card_id AND f.latest_recorded_at IS NULL
  )
  INSERT INTO card_latest_prices AS clp (card_id, latest_price_uah, previous_price_uah, latest_recorded_at)
  SELECT card_id, latest_price_uah, previous_price_uah, latest_recorded_at
  FROM fresh
  WHERE latest_recorded_at IS NOT NULL
  ON CONFLICT (card_id) DO UPDATE SET
    latest_price_uah = EXCLUDED.latest_price_uah,
    previous_price_uah = EXCLUDED.previous_price_uah,
    latest_recorded_at = EXCLUDED.latest_recorded_at
  -- A concurrent insert of an older point must not overwrite a newer one it could not see; deletes may move it back.
  WHERE TG_OP = 'DELETE' OR EXCLUDED.latest_recorded_at >= clp.latest_recorded_at;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER price_history_latest_after_insert
AFTER INSERT ON price_history
REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION refresh_card_latest_prices();

CREATE OR REPLACE TRIGGER price_history_latest_after_update
AFTER UPDATE ON price_history
REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION refresh_card_latest_prices();

CREATE OR REPLACE TRIGGER price_history_latest_after_delete
AFTER DELETE ON price_history
REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION refresh_card_latest_prices();
