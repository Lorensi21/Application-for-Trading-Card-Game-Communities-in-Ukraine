-- Records KOLODA's commission when an escrow settles: the rate in force, the fee and what the seller is paid out. Kept on
-- the escrow row so a later change of Listing.targetCommissionRate never rewrites past settlements.
ALTER TABLE escrow_transactions
  ADD COLUMN IF NOT EXISTS commission_rate NUMERIC(5,4),
  ADD COLUMN IF NOT EXISTS commission_uah NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS seller_payout_uah NUMERIC(12,2);

-- Settlements made before this migration used the same 2.5% rate.
UPDATE escrow_transactions
SET commission_rate = 0.025,
    commission_uah = round(amount * 0.025, 2),
    seller_payout_uah = amount - round(amount * 0.025, 2)
WHERE escrow_status = 'Settled' AND commission_uah IS NULL;

DO $$ BEGIN
  ALTER TABLE escrow_transactions ADD CONSTRAINT escrow_commission_on_settlement CHECK (
    (escrow_status = 'Settled') = (commission_rate IS NOT NULL AND commission_uah IS NOT NULL AND seller_payout_uah IS NOT NULL)
    AND (commission_uah IS NULL OR (commission_uah >= 0 AND seller_payout_uah >= 0 AND commission_uah + seller_payout_uah = amount))
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
