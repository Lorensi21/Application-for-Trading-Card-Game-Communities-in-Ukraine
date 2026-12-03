import fs from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { UPLOADS_DIR } from '../config/constants';
import type { UserRecord } from '../domain/types';
import { deleteUploadRecords, listKnownUploadFilenames, listUnreferencedUploads, recordUpload } from '../repositories/uploadRepository';
import { pool } from '../config/db';
import { AppError } from '../utils/errors';
import { randomUUID } from 'crypto';

const ALLOWED = new Set(['jpeg', 'png', 'webp']);
const UPLOAD_FILE_RE = /^[0-9a-f-]{36}\.webp$/i;

export async function saveImage(user: UserRecord, file: Express.Multer.File) {
  if (!ALLOWED.has(file.mimetype.replace('image/', ''))) {
    throw new AppError(422, 'INVALID_FILE', 'Only JPEG, PNG, and WebP images are allowed');
  }
  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(file.buffer).metadata();
  } catch {
    throw new AppError(422, 'INVALID_FILE', 'The file is not a readable image');
  }
  if (!metadata.format || !ALLOWED.has(metadata.format)) {
    throw new AppError(422, 'INVALID_FILE', 'Only JPEG, PNG, and WebP images are allowed');
  }
  if ((metadata.width ?? 0) < 32 || (metadata.height ?? 0) < 32) {
    throw new AppError(422, 'INVALID_FILE', 'Image is too small');
  }
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const filename = `${randomUUID()}.webp`;
  const optimized = await sharp(file.buffer)
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
  await fs.writeFile(path.join(UPLOADS_DIR, filename), optimized);
  // Ownership: a listing may only use photos its seller uploaded. The file is already the final size and quality, so no
  // second encoding pass is queued (it used to re-encode every photo at a lower quality).
  await recordUpload(pool, filename, user.id);
  return { url: `/uploads/${filename}` };
}

/** Uploads nobody attached within this many hours are deleted; the grace period covers a listing form left open overnight. */
const ORPHAN_GRACE_HOURS = 48;

/**
 * Deletes uploaded photos that no portfolio item or listing uses: tracked uploads past the grace period, and files on disk
 * from before uploads were tracked. Returns how many files were removed.
 */
export async function purgeOrphanUploads(): Promise<number> {
  const tracked = await listUnreferencedUploads(pool, ORPHAN_GRACE_HOURS);
  await deleteUploadRecords(pool, tracked);
  const known = await listKnownUploadFilenames(pool);
  const cutoff = Date.now() - ORPHAN_GRACE_HOURS * 3600_000;
  const untracked: string[] = [];
  for (const name of await fs.readdir(UPLOADS_DIR).catch(() => [] as string[])) {
    if (!UPLOAD_FILE_RE.test(name) || known.has(name.toLowerCase())) continue;
    const stat = await fs.stat(path.join(UPLOADS_DIR, name)).catch(() => null);
    if (stat && stat.mtimeMs < cutoff) untracked.push(name);
  }
  let removed = 0;
  for (const name of [...tracked, ...untracked]) {
    try {
      await fs.unlink(path.join(UPLOADS_DIR, name));
      removed += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`Could not delete orphan upload ${name}`, error);
    }
  }
  return removed;
}
