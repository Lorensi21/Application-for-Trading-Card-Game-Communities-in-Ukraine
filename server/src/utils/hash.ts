import { createHash, randomInt, timingSafeEqual } from 'crypto';

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Short fingerprint of a password hash, carried in every JWT. Changing the password changes the hash, so tokens issued
 * before a reset stop matching and are rejected. It reveals nothing usable: it is a hash of a bcrypt hash.
 */
export function passwordVersion(passwordHash: string): string {
  return sha256(passwordHash).slice(0, 16);
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

export function secretsMatch(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function newTrackingNumber(): string {
  let digits = '';
  for (let i = 0; i < 14; i += 1) digits += randomInt(0, 10).toString();
  return `NP${digits}`;
}
