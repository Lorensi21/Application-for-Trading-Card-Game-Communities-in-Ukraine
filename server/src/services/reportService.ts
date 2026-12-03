import { pool } from '../config/db';
import { asRegisteredUser, Report } from '../domain/models';
import type { ReportReason, UserRecord } from '../domain/types';
import { findListingById } from '../repositories/listingRepository';
import { findReportById, insertReport, listReports, listReportsForReporter, lockReport, resolveReportRow } from '../repositories/reportRepository';
import { AppError } from '../utils/errors';
import { withTransaction } from '../utils/transaction';
import { cancelListingAsAdmin } from './listingService';

export async function fileReport(
  user: UserRecord,
  input: { listingId: string; reason: ReportReason; description: string },
) {
  asRegisteredUser(user).reportListing();
  const listing = await findListingById(pool, input.listingId);
  if (!listing) throw new AppError(404, 'NOT_FOUND', 'Listing not found');
  if (listing.sellerId === user.id) throw new AppError(422, 'SELF_REPORT', 'You cannot report your own listing');
  try {
    return await insertReport(pool, { ...input, reporterId: user.id });
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
      throw new AppError(409, 'DUPLICATE_REPORT', 'You already have an open report on this listing');
    }
    throw error;
  }
}

export async function getReports(resolved?: boolean) {
  return listReports(pool, resolved);
}

/** A reporter sees the outcome and the moderator's reply, not which staff account handled it. */
export async function getMyReports(user: UserRecord) {
  asRegisteredUser(user);
  const reports = await listReportsForReporter(pool, user.id);
  return reports.map(({ resolvedByAdminId: _staff, ...report }) => report);
}

/**
 * Closes a report; with `remove_listing` the listing comes down in the same commit. A listing that is already cancelled
 * needs nothing more. A sold one cannot come down (the buyer's money is in escrow), so the moderator is told so instead
 * of seeing a success that changed nothing. `removedListing` says whether this call took the listing off the market.
 */
export async function resolveReport(adminId: string, reportId: string, action: 'dismiss' | 'remove_listing', response: string) {
  const removedListing = await withTransaction(async (client) => {
    const locked = await lockReport(client, reportId);
    if (!locked) throw new AppError(404, 'NOT_FOUND', 'Report not found');
    const report = new Report(locked.isResolved, locked.resolvedByAdminId);
    report.assignToAdmin(adminId);
    report.resolve();
    let removed = false;
    if (action === 'remove_listing') {
      try {
        await cancelListingAsAdmin(client, locked.listingId);
        removed = true;
      } catch (error) {
        if (error instanceof AppError && error.code === 'LISTING_SOLD') {
          throw new AppError(
            409,
            'LISTING_SOLD',
            'This listing is already sold and its order is in escrow, so it cannot be taken down. Reply to the reporter and dismiss the report instead.',
          );
        }
        if (!(error instanceof AppError) || error.code !== 'LISTING_NOT_CANCELLABLE') throw error;
      }
    }
    await resolveReportRow(client, reportId, adminId, response);
    return removed;
  });
  const report = await findReportById(pool, reportId);
  if (!report) throw new AppError(404, 'NOT_FOUND', 'Report not found');
  return { report, removedListing };
}
