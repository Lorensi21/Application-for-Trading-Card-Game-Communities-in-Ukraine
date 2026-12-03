-- 1) Migration 004 skipped reports_one_open_per_reporter_uidx when duplicate open reports existed, and an applied
--    migration never runs again. Close all but the newest open report per reporter and listing, then create the index.
UPDATE reports r
SET is_resolved = TRUE,
    completed_at = NOW(),
    admin_response = 'Closed automatically: the same person reported this listing again, and the newer report is the one under review.'
WHERE r.is_resolved = FALSE
  AND EXISTS (
    SELECT 1 FROM reports newer
    WHERE newer.listing_id = r.listing_id
      AND newer.reporter_id = r.reporter_id
      AND newer.is_resolved = FALSE
      AND (newer.created_at, newer.report_id) > (r.created_at, r.report_id)
  );
CREATE UNIQUE INDEX IF NOT EXISTS reports_one_open_per_reporter_uidx
  ON reports (listing_id, reporter_id) WHERE is_resolved = FALSE;

-- 2) Uploads are now stored at their final size and quality, so the optimize_image job (a second, lossy re-encode) is gone.
--    Close any still queued so they do not sit in the queue forever.
UPDATE background_jobs
SET status = 'completed', finished_at = NOW(), result = '{"skipped": "uploads are stored final-size; re-encoding was removed"}'::jsonb
WHERE job_type = 'optimize_image' AND status IN ('pending', 'running');
