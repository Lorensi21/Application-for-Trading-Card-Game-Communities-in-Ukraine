-- Until now every card's 89 back-filled history points were stored under the real provider's name (cardmarket, optcg,
-- scryfall) although only the import-day point came from that provider. New imports store the back-fill as 'synthetic'.
-- The existing ~11M rows are relabelled by a background job in small batches: one startup transaction would hold the app
-- past Azure's start timeout. Only points recorded before today are considered, so a price refresh later today (stamped
-- today 00:01 UTC) is never mistaken for an import point. Jobs run one at a time in queue order, so this one finishes
-- before any catalog sync queued after it.
INSERT INTO background_jobs (job_type, payload)
SELECT 'relabel_synthetic_history', jsonb_build_object('before', date_trunc('day', NOW(), 'UTC'))
WHERE EXISTS (SELECT 1 FROM price_history)
  AND NOT EXISTS (SELECT 1 FROM background_jobs WHERE job_type = 'relabel_synthetic_history');
