import { pool } from '../config/db';
import { SYNTHETIC_PROVIDER } from '../utils/priceSeries';

/** Providers that the old import also wrote on its 89 back-filled points. `admin_override` points are never touched. */
const IMPORT_PROVIDERS = ['cardmarket', 'optcg', 'scryfall', 'estimated'];
const CARDS_PER_BATCH = 500;
const BATCH_PAUSE_MS = 250;

/** A batch that lost a deadlock or serialization race (e.g. with a price write on the same cards) is simply run again. */
async function withRetry<T>(run: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (attempt >= attempts || (code !== '40P01' && code !== '40001')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
}

/**
 * Relabels back-filled points as `synthetic`. For each card, the newest point recorded before `before` is the real
 * import-day price; every older point from the same import is back-fill. Works through the cards in key order, one
 * committed batch at a time, so it can stop and be re-run safely: batches already relabelled change nothing.
 */
export async function relabelSyntheticHistory(before: string): Promise<{ cards: number; relabelled: number }> {
  const cutoff = new Date(before);
  if (Number.isNaN(cutoff.getTime())) throw new Error('relabel_synthetic_history needs a valid "before" timestamp');
  let after = '';
  let cards = 0;
  let relabelled = 0;
  // Batched on purpose: one statement over ~11M rows would be a single huge transaction on the B1ms database.
  for (;;) {
    const { rows } = await withRetry(() => pool.query<{ last_id: string | null; batch_size: string; relabelled: string }>(
      `WITH batch AS (
         SELECT card_id FROM cards WHERE card_id > $1 ORDER BY card_id LIMIT $2
       ),
       import_point AS (
         SELECT ph.card_id, MAX(ph.recorded_at) AS at
         FROM price_history ph
         JOIN batch b ON b.card_id = ph.card_id
         WHERE ph.recorded_at < $3 AND ph.data_provider = ANY ($4::varchar[])
         GROUP BY ph.card_id
       ),
       relabelled AS (
         UPDATE price_history ph
         SET data_provider = $5
         FROM import_point ip
         WHERE ph.card_id = ip.card_id AND ph.recorded_at < ip.at AND ph.data_provider = ANY ($4::varchar[])
         RETURNING 1
       )
       SELECT (SELECT MAX(card_id) FROM batch) AS last_id,
              (SELECT COUNT(*) FROM batch)::text AS batch_size,
              (SELECT COUNT(*) FROM relabelled)::text AS relabelled`,
      [after, CARDS_PER_BATCH, cutoff.toISOString(), IMPORT_PROVIDERS, SYNTHETIC_PROVIDER],
    ));
    const row = rows[0];
    if (!row?.last_id) break;
    after = row.last_id;
    cards += Number(row.batch_size);
    relabelled += Number(row.relabelled);
    if (cards % (CARDS_PER_BATCH * 20) === 0) console.log(`Synthetic history: ${cards} cards checked, ${relabelled} points relabelled`);
    // A short breather per batch keeps the 1-vCore production database responsive for live requests.
    await new Promise((resolve) => setTimeout(resolve, BATCH_PAUSE_MS));
  }
  console.log(`Synthetic history: done, ${cards} cards checked, ${relabelled} points relabelled`);
  return { cards, relabelled };
}
