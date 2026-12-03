-- Catalog search matches the name or the card id ("OP01-001", "sv01-086") with ILIKE '%…%'. The name already has a trigram
-- index; without one on card_id the OR forced a full scan of all 126k cards on every search.
DO $$ BEGIN
  CREATE INDEX IF NOT EXISTS cards_card_id_trgm_idx ON cards USING GIN (card_id gin_trgm_ops);
EXCEPTION WHEN undefined_object THEN
  RAISE NOTICE 'pg_trgm is not installed; card id search stays a sequential scan';
END $$;
