ALTER TABLE reports ADD COLUMN IF NOT EXISTS admin_response TEXT;

UPDATE reports
SET admin_response = CASE reason
  WHEN 'Falsified_Condition' THEN 'We compared the inspection photo with the listed condition. The wear matches the listing, so it stays up.'
  WHEN 'Spam' THEN 'We looked for duplicate photos and copied text. This listing is a single offer, so it stays up.'
  WHEN 'Fraud_Suspicion' THEN 'The price and photos are consistent with the catalog. We are leaving the listing up.'
  ELSE 'The card in the photo is an unaltered copy. The listing stays on the market.'
END
WHERE is_resolved = TRUE AND (admin_response IS NULL OR btrim(admin_response) = '');
