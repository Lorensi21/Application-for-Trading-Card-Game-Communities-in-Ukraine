ALTER TABLE card_sets
  ADD COLUMN IF NOT EXISTS game VARCHAR(16) NOT NULL DEFAULT 'pokemon';

DO $$
BEGIN
  ALTER TABLE card_sets
    ADD CONSTRAINT card_sets_game_check CHECK (game IN ('pokemon', 'onepiece', 'magic'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

UPDATE card_sets
SET game = 'onepiece'
WHERE set_code LIKE 'OP-%'
   OR set_code LIKE 'EB-%'
   OR set_code LIKE 'PRB-%'
   OR set_code LIKE 'ST-%';

CREATE INDEX IF NOT EXISTS card_sets_game_idx ON card_sets (game);
