import fs from 'fs';
import multer from 'multer';
import { UPLOADS_DIR } from '../config/constants';
import { AppError } from '../utils/errors';

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const storage = multer.memoryStorage();

function fileFilter(_req: Express.Request, file: Express.Multer.File, cb: multer.FileFilterCallback) {
  if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
    cb(null, true);
    return;
  }
  cb(new AppError(422, 'INVALID_FILE', 'Only JPEG, PNG, and WebP images are allowed'));
}

export const uploadImage = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter,
});
