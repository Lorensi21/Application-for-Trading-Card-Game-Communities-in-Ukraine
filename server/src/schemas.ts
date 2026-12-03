import { z } from 'zod';

const condition = z.enum(['Mint', 'Lightly_Played', 'Heavily_Played', 'Damaged']);
const reportReason = z.enum(['Spam', 'Prohibited_Item', 'Fraud_Suspicion', 'Falsified_Condition']);

function optionalQueryNumber(min?: number, max?: number) {
  return z
    .union([z.string(), z.number()])
    .optional()
    .transform((value, ctx) => {
      if (value === undefined || value === '') return undefined;
      const parsed = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(parsed)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Must be a number' });
        return z.NEVER;
      }
      if (min !== undefined && parsed < min) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Must be at least ${min}` });
        return z.NEVER;
      }
      if (max !== undefined && parsed > max) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Must be at most ${max}` });
        return z.NEVER;
      }
      return parsed;
    });
}

/** UAH amounts are stored as NUMERIC(12,2); a third decimal would be rounded away (0.001 -> 0.00) and then fail the CHECK. */
const uahAmount = z.number().positive().max(10_000_000).multipleOf(0.01, 'Use at most 2 decimal places (whole kopiykas)');

/** bcrypt only reads the first 72 bytes; a Cyrillic letter takes 2, so a 72-character limit alone would truncate silently. */
const newPassword = z
  .string()
  .min(8)
  .max(72)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password is too long: use at most 72 bytes (about 36 Cyrillic letters)');

const priceRangeOk = (query: { minPrice?: number; maxPrice?: number }) =>
  query.minPrice === undefined || query.maxPrice === undefined || query.minPrice <= query.maxPrice;
const priceRangeIssue = { message: 'The minimum price is above the maximum price', path: ['minPrice'] };

function optionalQueryInt(min: number, max: number, fallback: number) {
  return z
    .union([z.string(), z.number()])
    .optional()
    .transform((value, ctx) => {
      if (value === undefined || value === '') return fallback;
      const parsed = typeof value === 'number' ? value : Number(value);
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Must be an integer from ${min} to ${max}` });
        return z.NEVER;
      }
      return parsed;
    });
}

export const registerSchema = z
  .object({
    email: z.string().trim().email().max(255).transform((value) => value.toLowerCase()),
    password: newPassword,
    userName: z
      .string()
      .trim()
      .min(3)
      .max(32)
      .regex(/^[A-Za-z0-9_]+$/, 'Use letters, numbers, and underscores'),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().email().transform((value) => value.toLowerCase()),
    password: z.string().min(1).max(72),
  })
  .strict();

export const profileSchema = z
  .object({
    email: z.string().trim().email().max(255).transform((value) => value.toLowerCase()),
    currentPassword: z.string().min(1).max(72),
  })
  .strict();

export const catalogQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    set: z.string().trim().max(32).optional(),
    rarity: z.string().trim().max(64).optional(),
    game: z.enum(['pokemon', 'onepiece', 'magic']).optional(),
    minPrice: optionalQueryNumber(0),
    maxPrice: optionalQueryNumber(0),
    sort: z.enum(['price_desc', 'price_asc', 'change_asc', 'change_desc']).optional(),
    page: optionalQueryInt(1, 10_000, 1),
    limit: optionalQueryInt(1, 48, 24),
  })
  .strict()
  .refine(priceRangeOk, priceRangeIssue);

export const listingQuerySchema = z
  .object({
    q: z.string().trim().max(80).optional(),
    condition: condition.optional(),
    rarity: z.string().trim().max(64).optional(),
    minPrice: optionalQueryNumber(0),
    maxPrice: optionalQueryNumber(0),
    sort: z.enum(['price_desc', 'price_asc', 'change_asc', 'change_desc']).optional(),
    game: z.enum(['pokemon', 'onepiece', 'magic']).optional(),
    page: optionalQueryInt(1, 10_000, 1),
    limit: optionalQueryInt(1, 48, 24),
  })
  .strict()
  .refine(priceRangeOk, priceRangeIssue);

export const rarityQuerySchema = z
  .object({
    game: z.enum(['pokemon', 'onepiece', 'magic']).optional(),
  })
  .strict();

export const cardParamSchema = z.object({ cardId: z.string().trim().min(1).max(64) }).strict();
export const setParamSchema = z.object({ setCode: z.string().trim().min(1).max(32) }).strict();
export const uuidParamSchema = z.object({ id: z.string().uuid() }).strict();
export const portfolioItemSchema = z
  .object({
    cardId: z.string().trim().min(1).max(64),
    condition,
    isGraded: z.boolean().optional().default(false),
  })
  .strict();

export const conditionSchema = z
  .object({
    condition,
    isGraded: z.boolean().optional(),
  })
  .strict();

export const createListingSchema = z
  .object({
    portfolioItemId: z.string().uuid(),
    askingPriceUAH: uahAmount,
    inspectionPhotos: z.array(z.string().trim().min(1).max(500)).min(1).max(4),
  })
  .strict();

/**
 * Nova Poshta delivery details for the simulated checkout. City and branch are Nova Poshta refs, verified server-side against the
 * real API before the order is accepted. Not persisted (Shipment has no address field).
 */
const deliverySchema = z
  .object({
    recipientName: z.string().trim().min(2).max(80),
    // Ukrainian mobile format: +380 followed by exactly 9 digits (spaces, dashes and brackets are ignored).
    phone: z
      .string()
      .trim()
      .transform((value) => value.replace(/[\s()-]/g, ''))
      .refine((value) => /^\+380\d{9}$/.test(value), 'Phone must look like +380501234567 (+380 and 9 digits)'),
    cityRef: z.string().uuid(),
    branchRef: z.string().uuid(),
  })
  .strict();

export const npCitiesQuerySchema = z
  .object({
    q: z
      .string()
      .trim()
      .min(2)
      .max(60)
      // Nova Poshta only matches Ukrainian letters; anything else is an upstream error, so say what to do instead.
      .refine((value) => /[\u0400-\u04FF]/.test(value), 'Type the city name in Ukrainian letters, for example Львів'),
  })
  .strict();
export const npBranchesQuerySchema = z.object({ cityRef: z.string().uuid() }).strict();

export const checkoutSchema = z.object({ listingId: z.string().uuid(), delivery: deliverySchema }).strict();

export const reportSchema = z
  .object({
    listingId: z.string().uuid(),
    reason: reportReason,
    description: z.string().trim().min(10).max(2000),
  })
  .strict();

export const webhookSchema = z
  .object({
    trackingNumber: z.string().trim().min(4).max(64),
    shippingStatus: z.enum(['On_The_Way', 'Delivered', 'Returned']),
  })
  .strict();

export const resolveSchema = z
  .object({
    action: z.enum(['dismiss', 'remove_listing']),
    response: z.string().trim().min(10).max(2000),
  })
  .strict();

export const removeListingSchema = z.object({ reason: z.string().trim().min(10).max(1000) }).strict();

export const priceSchema = z.object({ priceUAH: uahAmount }).strict();

export const addCardSchema = z
  .object({
    cardId: z.string().trim().min(1).max(64),
    setCode: z.string().trim().min(1).max(32),
    setName: z.string().trim().min(1).max(255).optional(),
    cardName: z.string().trim().min(1).max(255),
    rarity: z.string().trim().max(64).optional(),
    hitPoints: z.number().int().min(0).max(9999).optional(),
    manaCost: z.number().int().min(0).max(30).optional(),
    baseImageUrl: z.string().trim().url().max(500).optional(),
    priceUAH: uahAmount.optional(),
  })
  .strict();

export const reportsQuerySchema = z
  .object({
    resolved: z.enum(['true', 'false']).optional(),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({ email: z.string().trim().email().max(255).transform((value) => value.toLowerCase()) })
  .strict();

export const resetPasswordSchema = z
  .object({ token: z.string().regex(/^[a-f0-9]{64}$/, 'This reset link is not valid'), password: newPassword })
  .strict();

export const portfolioHistoryQuerySchema = z
  .object({ days: z.enum(['7', '30', '90']).optional().default('30').transform(Number) })
  .strict();
