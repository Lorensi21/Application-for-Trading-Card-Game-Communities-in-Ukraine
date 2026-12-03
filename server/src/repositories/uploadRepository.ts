import type { Db } from '../utils/transaction';

/** Records who uploaded a stored image; listings may only use their seller's own uploads. */
export async function recordUpload(db: Db, filename: string, ownerId: string): Promise<void> {
  await db.query(`INSERT INTO uploaded_images (filename, owner_id) VALUES ($1, $2)`, [filename, ownerId]);
}

/** Tracked uploads older than `graceHours` that no portfolio item or listing points at. */
export async function listUnreferencedUploads(db: Db, graceHours: number): Promise<string[]> {
  const { rows } = await db.query<{ filename: string }>(
    `SELECT ui.filename
     FROM uploaded_images ui
     WHERE ui.created_at < NOW() - make_interval(hours => $1)
       AND NOT EXISTS (SELECT 1 FROM portfolio_items pi WHERE ('/uploads/' || ui.filename) = ANY (pi.photo_urls))
       AND NOT EXISTS (SELECT 1 FROM listings l WHERE ('/uploads/' || ui.filename) = ANY (l.inspection_photos))
     LIMIT 1000`,
    [graceHours],
  );
  return rows.map((row) => row.filename);
}

export async function deleteUploadRecords(db: Db, filenames: string[]): Promise<void> {
  if (filenames.length === 0) return;
  await db.query(`DELETE FROM uploaded_images WHERE filename = ANY ($1::varchar[])`, [filenames]);
}

/** Every file name the app still knows: tracked uploads plus any photo a portfolio item or listing points at. */
export async function listKnownUploadFilenames(db: Db): Promise<Set<string>> {
  const { rows } = await db.query<{ filename: string }>(
    `SELECT lower(filename) AS filename FROM uploaded_images
     UNION
     SELECT lower(substring(url FROM '^/uploads/([0-9a-fA-F-]{36}\.webp)$'))
     FROM (SELECT unnest(photo_urls) AS url FROM portfolio_items
           UNION ALL
           SELECT unnest(inspection_photos) FROM listings) used
     WHERE url LIKE '/uploads/%'`,
  );
  return new Set(rows.map((row) => row.filename).filter(Boolean));
}
