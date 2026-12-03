import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

const candidates = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), 'server/.env'),
  path.resolve(__dirname, '../../.env'),
];

for (const candidate of candidates) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
    break;
  }
}

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  WEBHOOK_SECRET: z.string().min(8),
  CLIENT_URL: z.string().url(),
  /** Number of reverse proxies in front of the API (1 on Azure App Service, 0 locally). */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  /** Where uploaded photos are stored; on Azure this must sit under /home so it survives redeploys. */
  UPLOADS_DIR: z.string().trim().optional().default(''),
  NOVA_POSHTA_API_KEY: z.string().trim().optional().default(''),
  GEMINI_API_KEY: z.string().trim().optional().default(''),
  GEMINI_API_KEYS: z.string().trim().optional().default(''),
  SMTP_URL: z.string().trim().optional().default(''),
  MAIL_FROM: z.string().trim().min(3).default('KOLODA <no-reply@koloda.local>'),
  /**
   * Recipient domains that never get email, comma-separated. koloda.ua holds the demo and crowd accounts but is not our
   * domain: mail there would bounce, burn the SMTP quota, or reach whoever owns it (reset links included).
   */
  MAIL_BLOCKED_DOMAINS: z.string().trim().optional().default('koloda.ua'),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.8-flash'),
  GEMINI_FALLBACK_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
  console.error(`Missing or invalid environment variables. ${details}`);
  process.exit(1);
}

export const env = parsed.data;

/** Every configured Gemini key, primary first, duplicates removed. */
export const GEMINI_KEYS: string[] = [...new Set([env.GEMINI_API_KEY, ...env.GEMINI_API_KEYS.split(',')].map((key) => key.trim()).filter(Boolean))];
