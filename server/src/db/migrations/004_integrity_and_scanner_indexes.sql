-- One open report per reporter per listing: stops report spam and double-submits.
DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS reports_one_open_per_reporter_uidx
    ON reports (listing_id, reporter_id) WHERE is_resolved = FALSE;
EXCEPTION WHEN unique_violation THEN
  RAISE NOTICE 'Duplicate open reports exist; resolve them, then re-run to add reports_one_open_per_reporter_uidx';
END $$;

-- Scanner ranking: trigram similarity over lower-cased names, and card_id lookups by printed collector code.
DO $$ BEGIN
  CREATE INDEX IF NOT EXISTS cards_name_lower_trgm_idx ON cards USING GIN (lower(card_name) gin_trgm_ops);
EXCEPTION WHEN undefined_object THEN
  RAISE NOTICE 'pg_trgm is not installed; scanner falls back to ILIKE ranking';
END $$;
CREATE INDEX IF NOT EXISTS cards_card_id_upper_idx ON cards (upper(split_part(card_id, '_', 1)));
