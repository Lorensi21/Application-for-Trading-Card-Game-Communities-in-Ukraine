import fs from 'fs';
import path from 'path';
import { UPLOADS_DIR } from '../config/constants';
import type { Db } from '../utils/transaction';
import { AppError } from '../utils/errors';

const UPLOAD_RE = /^\/uploads\/([0-9a-f-]{36}\.webp)$/i;
/** Hosts that serve the official card art stored in `cards.base_image_url` (Pokémon, One Piece, Magic). */
const CATALOG_RE = /^https:\/\/(assets\.tcgdex\.net|images\.pokemontcg\.io|images\.scrydex\.com|cards\.scryfall\.io|optcgapi\.com)\/[A-Za-z0-9/_.\-]+(\?[A-Za-z0-9=&_.\-]*)?$/;

/**
 * Checks photo URLs for a portfolio item or listing. An uploaded photo must exist and belong to `ownerId`; official catalog
 * art is allowed as an extra. With `requireOwnUpload`, at least one photo must be the owner's own upload, because catalog
 * art shows a perfect card and says nothing about the condition of the copy being sold.
 */
export async function assertPhotoUrls(
  db: Db,
  urls: string[],
  limits: { min: number; max: number; ownerId: string; requireOwnUpload?: boolean },
): Promise<string[]> {
  const unique = [...new Set(urls.map((url) => url.trim()))];
  if (unique.length < limits.min || unique.length > limits.max) {
    throw new AppError(422, 'INVALID_PHOTO', `Provide between ${limits.min} and ${limits.max} photos`);
  }
  const uploads: string[] = [];
  for (const url of unique) {
    const upload = UPLOAD_RE.exec(url);
    if (upload) {
      const full = path.resolve(UPLOADS_DIR, upload[1]);
      if (!full.startsWith(path.resolve(UPLOADS_DIR)) || !fs.existsSync(full)) {
        throw new AppError(422, 'PHOTO_NOT_FOUND', 'One of the uploaded photos could not be found. Upload it again.');
      }
      uploads.push(upload[1].toLowerCase());
      continue;
    }
    if (CATALOG_RE.test(url)) continue;
    throw new AppError(422, 'INVALID_PHOTO', 'Photos must be images you uploaded or official catalog art');
  }
  if (uploads.length > 0) {
    const { rows } = await db.query<{ filename: string }>(
      `SELECT filename FROM uploaded_images WHERE filename = ANY ($1::varchar[]) AND owner_id = $2`,
      [uploads, limits.ownerId],
    );
    if (rows.length < new Set(uploads).size) {
      throw new AppError(403, 'PHOTO_NOT_YOURS', 'You can only use photos you uploaded yourself');
    }
  }
  if (limits.requireOwnUpload && uploads.length === 0) {
    throw new AppError(
      422,
      'OWN_PHOTO_REQUIRED',
      'Add at least one photo of your own copy. The catalog image shows a perfect card, so buyers need to see yours.',
    );
  }
  return unique;
}
