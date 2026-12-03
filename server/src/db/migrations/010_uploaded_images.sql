-- Who uploaded each photo. A listing's inspection photos must include one the seller took themselves, and an uploaded
-- file can only be attached by the account that uploaded it (before, any existing /uploads file was accepted).
CREATE TABLE IF NOT EXISTS uploaded_images (
  filename VARCHAR(64) PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS uploaded_images_owner_idx ON uploaded_images (owner_id);

-- Back-fill. Every upload so far queued an optimize_image job with the file name and the uploader, which is the most
-- reliable record, so it goes first; photos already attached to a portfolio item or listing fill any gaps.
INSERT INTO uploaded_images (filename, owner_id, created_at)
SELECT DISTINCT ON (payload->>'filename') payload->>'filename', created_by, created_at
FROM background_jobs
WHERE job_type = 'optimize_image' AND created_by IS NOT NULL AND payload->>'filename' ~ '^[0-9a-f-]{36}\.webp$'
ORDER BY payload->>'filename', created_at
ON CONFLICT (filename) DO NOTHING;

INSERT INTO uploaded_images (filename, owner_id)
SELECT DISTINCT substring(url FROM '^/uploads/([0-9a-f-]{36}\.webp)$'), p.user_id
FROM portfolio_items pi
JOIN portfolios p ON p.id = pi.portfolio_id
CROSS JOIN LATERAL unnest(pi.photo_urls) AS url
WHERE url ~ '^/uploads/[0-9a-f-]{36}\.webp$'
ON CONFLICT (filename) DO NOTHING;

INSERT INTO uploaded_images (filename, owner_id)
SELECT DISTINCT substring(url FROM '^/uploads/([0-9a-f-]{36}\.webp)$'), l.seller_id
FROM listings l
CROSS JOIN LATERAL unnest(l.inspection_photos) AS url
WHERE url ~ '^/uploads/[0-9a-f-]{36}\.webp$'
ON CONFLICT (filename) DO NOTHING;
