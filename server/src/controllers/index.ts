import type { NextFunction, Request, Response } from 'express';
import type { UserRecord } from '../domain/types';
import { env } from '../config/env';
import { AppError } from '../utils/errors';
import { secretsMatch } from '../utils/hash';
import { sendOk } from '../utils/response';
import * as authService from '../services/authService';
import * as catalogService from '../services/catalogService';
import * as scannerService from '../services/scannerService';
import * as portfolioService from '../services/portfolioService';
import * as listingService from '../services/listingService';
import * as escrowService from '../services/escrowService';
import * as novaPoshtaService from '../services/novaPoshtaService';
import * as reportService from '../services/reportService';
import * as adminService from '../services/adminService';
import * as uploadService from '../services/uploadService';

function actor(req: Request): UserRecord {
  if (!req.authUser) throw new AppError(401, 'UNAUTHORIZED', 'Sign in required');
  return req.authUser;
}

export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res, next).catch(next);
  };
}

export const register = asyncHandler(async (req, res) => {
  const result = await authService.register(req.body);
  sendOk(res, result, 'Account created', 201);
});

export const login = asyncHandler(async (req, res) => {
  const result = await authService.login(req.body);
  sendOk(res, result, 'Signed in');
});

export const forgotPassword = asyncHandler(async (req, res) => {
  await authService.forgotPassword(req.body.email);
  sendOk(res, null, 'Reset link sent. It works once and expires in 30 minutes.');
});

export const resetPassword = asyncHandler(async (req, res) => {
  await authService.resetPassword(req.body.token, req.body.password);
  sendOk(res, null, 'Password updated. You can sign in now');
});

export const me = asyncHandler(async (req, res) => {
  sendOk(res, await authService.currentProfile(actor(req)), 'Profile loaded');
});

export const updateProfile = asyncHandler(async (req, res) => {
  sendOk(res, await authService.updateProfile(actor(req), req.body.email, req.body.currentPassword), 'Email updated');
});

export const listSets = asyncHandler(async (_req, res) => {
  sendOk(res, await catalogService.getSets(), 'Sets loaded');
});

export const listRarities = asyncHandler(async (req, res) => {
  const game = (req.query as { game?: string }).game;
  sendOk(res, await catalogService.getRarities(game), 'Rarities loaded');
});

export const browseCards = asyncHandler(async (req, res) => {
  const query = req.query as unknown as {
    q?: string;
    set?: string;
    rarity?: string;
    game?: string;
    minPrice?: number;
    maxPrice?: number;
    sort?: 'price_desc' | 'price_asc' | 'change_asc' | 'change_desc';
    page: number;
    limit: number;
  };
  const result = await catalogService.browseCatalog({
    q: query.q,
    setCode: query.set,
    rarity: query.rarity,
    game: query.game,
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    sort: query.sort,
    page: query.page,
    limit: query.limit,
  });
  sendOk(res, result.items, 'Catalog loaded', 200, { page: query.page, limit: query.limit, total: result.total });
});

export const getCard = asyncHandler(async (req, res) => {
  sendOk(res, await catalogService.getCard(req.params.cardId, req.authUser?.id), 'Card loaded');
});

export const getSet = asyncHandler(async (req, res) => {
  sendOk(res, await catalogService.getSet(req.params.setCode, req.authUser?.id), 'Set loaded');
});

/** The scanner routes require sign-in, so every scan is counted against the user's daily allowance. */
function scanActor(req: Request): scannerService.ScanActor {
  return { key: `user:${actor(req).id}`, limit: scannerService.USER_DAILY_SCAN_LIMIT };
}

export const scan = asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError(422, 'IMAGE_REQUIRED', 'Attach a card image');
  const result = await scannerService.scanCard(req.file.buffer, scanActor(req));
  sendOk(res, result, result.matches.length > 0 ? 'Scan complete' : 'No catalog card matched this photo');
});

export const scanQuota = asyncHandler(async (req, res) => {
  const actor = scanActor(req);
  sendOk(res, { limit: actor.limit, scansLeft: await scannerService.scansLeft(actor) }, 'Scan allowance loaded');
});

export const getPortfolio = asyncHandler(async (req, res) => {
  sendOk(res, await portfolioService.getPortfolio(actor(req)), 'Portfolio loaded');
});

export const portfolioHistory = asyncHandler(async (req, res) => {
  const { days } = req.query as unknown as { days: number };
  sendOk(res, await portfolioService.getValueHistory(actor(req), days), 'Portfolio value history loaded');
});

export const addPortfolioItem = asyncHandler(async (req, res) => {
  sendOk(res, await portfolioService.addItem(actor(req), req.body), 'Card added to your portfolio', 201);
});

export const updatePortfolioItem = asyncHandler(async (req, res) => {
  sendOk(res, await portfolioService.updateCondition(actor(req), req.params.id, req.body), 'Condition updated');
});

export const removePortfolioItem = asyncHandler(async (req, res) => {
  await portfolioService.removeItem(actor(req), req.params.id);
  sendOk(res, null, 'Card removed from your portfolio');
});

export const addPortfolioPhoto = asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError(422, 'IMAGE_REQUIRED', 'Attach a photo');
  await portfolioService.assertPhotoSlot(actor(req), req.params.id);
  const saved = await uploadService.saveImage(actor(req), req.file);
  const photos = await portfolioService.addPhoto(actor(req), req.params.id, saved.url);
  sendOk(res, { photos, ...saved }, 'Photo added', 201);
});

export const browseListings = asyncHandler(async (req, res) => {
  const query = req.query as unknown as {
    q?: string;
    condition?: 'Mint' | 'Lightly_Played' | 'Heavily_Played' | 'Damaged';
    rarity?: string;
    minPrice?: number;
    maxPrice?: number;
    sort?: 'price_desc' | 'price_asc' | 'change_asc' | 'change_desc';
    game?: string;
    page: number;
    limit: number;
  };
  const result = await listingService.browseListings(query);
  sendOk(res, result.items, 'Listings loaded', 200, { page: query.page, limit: query.limit, total: result.total });
});

export const getListing = asyncHandler(async (req, res) => {
  sendOk(res, await listingService.getListing(req.params.id), 'Listing loaded');
});

export const createListing = asyncHandler(async (req, res) => {
  sendOk(res, await listingService.listCardForSale(actor(req), req.body), 'Listing published', 201);
});

export const cancelListing = asyncHandler(async (req, res) => {
  sendOk(res, await listingService.cancelListing(actor(req), req.params.id), 'Listing cancelled');
});

export const checkout = asyncHandler(async (req, res) => {
  sendOk(res, await escrowService.executePurchase(actor(req), req.body.listingId, req.body.delivery), 'Escrow locked and Nova Poshta shipment created', 201);
});

export const novaPoshtaCities = asyncHandler(async (req, res) => {
  sendOk(res, await novaPoshtaService.searchCities(String(req.query.q)), 'Cities loaded');
});

export const novaPoshtaBranches = asyncHandler(async (req, res) => {
  sendOk(res, await novaPoshtaService.listBranches(String(req.query.cityRef)), 'Branches loaded');
});

export const myOrders = asyncHandler(async (req, res) => {
  sendOk(res, await escrowService.listMyOrders(actor(req)), 'Orders loaded');
});

export const shipmentWebhook = asyncHandler(async (req, res) => {
  const actorUser = req.webhookTrusted ? { kind: 'webhook' as const } : { kind: 'user' as const, user: actor(req) };
  sendOk(res, await escrowService.processWebPayload(req.body, actorUser), 'Shipment updated');
});

export function acceptWebhook(req: Request, _res: Response, next: NextFunction) {
  const provided = req.get('x-webhook-secret');
  if (provided && secretsMatch(provided, env.WEBHOOK_SECRET)) {
    req.webhookTrusted = true;
  } else if (!req.authUser) {
    next(new AppError(401, 'UNAUTHORIZED', 'A webhook secret or a signed-in buyer, seller, or admin is required'));
    return;
  }
  next();
}

export const createReport = asyncHandler(async (req, res) => {
  sendOk(res, await reportService.fileReport(actor(req), req.body), 'Report filed', 201);
});

export const adminHome = asyncHandler(async (_req, res) => {
  sendOk(res, await adminService.overview(), 'Admin overview loaded');
});

export const adminUsers = asyncHandler(async (req, res) => {
  sendOk(res, await adminService.users(actor(req)), 'Users loaded');
});

export const adminAlerts = asyncHandler(async (_req, res) => {
  sendOk(res, await adminService.alerts(), 'Alerts loaded');
});

export const adminListings = asyncHandler(async (_req, res) => {
  sendOk(res, await adminService.activeListings(), 'Listings loaded');
});

export const adminReports = asyncHandler(async (req, res) => {
  const resolved = req.query.resolved === 'true' ? true : req.query.resolved === 'false' ? false : undefined;
  sendOk(res, await reportService.getReports(resolved), 'Reports loaded');
});

export const banUser = asyncHandler(async (req, res) => {
  sendOk(res, await adminService.banUser(actor(req), req.params.id), 'User banned');
});

export const unbanUser = asyncHandler(async (req, res) => {
  sendOk(res, await adminService.unbanUser(actor(req), req.params.id), 'User unbanned');
});

export const myReports = asyncHandler(async (req, res) => {
  sendOk(res, await reportService.getMyReports(actor(req)), 'Your reports loaded');
});

export const resolveReport = asyncHandler(async (req, res) => {
  sendOk(res, await adminService.closeReport(actor(req), req.params.id, req.body.action, req.body.response), 'Report resolved');
});

export const removeListing = asyncHandler(async (req, res) => {
  sendOk(res, await adminService.removeListing(actor(req), req.params.id, req.body.reason), 'Listing removed');
});

export const overridePrice = asyncHandler(async (req, res) => {
  sendOk(res, await adminService.overridePrice(actor(req), req.params.cardId, req.body.priceUAH), 'Price overridden');
});

export const addCard = asyncHandler(async (req, res) => {
  sendOk(res, await adminService.addCard(actor(req), req.body), 'Card added to the catalog', 201);
});


export const upload = asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError(422, 'IMAGE_REQUIRED', 'Attach an image');
  sendOk(res, await uploadService.saveImage(actor(req), req.file), 'Image stored', 201);
});
