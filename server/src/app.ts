import fs from 'fs';
import path from 'path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env';
import { UPLOADS_DIR } from './config/constants';
import { errorHandler } from './middleware/errorHandler';
import { localize, requestLang } from './i18n';
import { globalLimiter } from './middleware/rateLimiter';
import { authRouter } from './routes/auth';
import { catalogRouter } from './routes/catalog';
import { scannerRouter } from './routes/scanner';
import { portfolioRouter } from './routes/portfolio';
import { listingRouter } from './routes/listings';
import { escrowRouter } from './routes/escrow';
import { webhookRouter } from './routes/webhooks';
import { reportRouter } from './routes/reports';
import { adminRouter } from './routes/admin';
import { uploadRouter } from './routes/uploads';

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

/** Built React client: `public/` inside the Azure bundle, `client/dist` in the repo. */
const CLIENT_DIST = [path.resolve(__dirname, '../public'), path.resolve(__dirname, '../../client/dist')].find((dir) =>
  fs.existsSync(path.join(dir, 'index.html')),
);

export const app = express();

app.set('trust proxy', env.TRUST_PROXY);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        // Card art comes from several public TCG image hosts; webcam/photo previews are blob: URLs.
        'img-src': ["'self'", 'data:', 'blob:', 'https:'],
        'media-src': ["'self'", 'blob:'],
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
      },
    },
  }),
);
app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    if (req.originalUrl.startsWith('/api')) {
      console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms`);
    }
  });
  next();
});

app.use('/uploads', express.static(UPLOADS_DIR, { index: false, dotfiles: 'deny', fallthrough: false }));

app.use('/api', globalLimiter);
app.get('/api/health', (_req, res) => {
  res.json({ success: true, message: 'KOLODA API is up', data: { service: 'koloda' } });
});

app.use('/api/auth', authRouter);
app.use('/api/catalog', catalogRouter);
app.use('/api/scanner', scannerRouter);
app.use('/api/portfolio', portfolioRouter);
app.use('/api/listings', listingRouter);
app.use('/api/escrow', escrowRouter);
app.use('/api/webhooks', webhookRouter);
app.use('/api/reports', reportRouter);
app.use('/api/admin', adminRouter);
app.use('/api/uploads', uploadRouter);

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: localize('Endpoint not found', requestLang(req)),
    error: { code: 'NOT_FOUND' },
  });
});

if (CLIENT_DIST) {
  // Vite fingerprints everything in assets/, so those files can be cached for a year.
  app.use('/assets', express.static(path.join(CLIENT_DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

app.use(errorHandler);
