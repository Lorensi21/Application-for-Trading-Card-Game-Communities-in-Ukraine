-- One escrow (and one shipment) per purchase. Before, a listing bought again after a return reused its refunded escrow row,
-- overwrote the buyer and deleted the old shipment, so the first buyer's order vanished. Now a refunded order stays as
-- history and the next purchase gets a new row. Only one escrow per listing may be open or settled at a time.
ALTER TABLE escrow_transactions DROP CONSTRAINT IF EXISTS escrow_transactions_listing_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS escrow_one_live_per_listing_uidx
  ON escrow_transactions (listing_id) WHERE escrow_status <> 'Refunded';
CREATE INDEX IF NOT EXISTS escrow_listing_idx ON escrow_transactions (listing_id);
