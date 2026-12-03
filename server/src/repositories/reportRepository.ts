import type { CardCondition, ReportReason } from '../domain/types';
import { asNum, iso } from '../utils/money';
import type { Db } from '../utils/transaction';
import { LATEST_PRICE_JOIN } from './sql';

export type ReportRecord = {
  reportId: string;
  listingId: string;
  reporterId: string;
  reporterName: string;
  resolvedByAdminId: string | null;
  reason: ReportReason;
  description: string;
  createdAt: string;
  completedAt: string | null;
  isResolved: boolean;
  adminResponse: string | null;
  cardName: string;
  listingStatus: string;
  askingPriceUAH: number;
  condition: CardCondition;
  isGraded: boolean;
  sellerName: string;
  inspectionPhotos: string[];
  setCode: string;
  setName: string;
  cardId: string;
  rarity: string | null;
  baseImageUrl: string | null;
  latestPriceUAH: number | null;
  listedAt: string;
};

type ReportRow = {
  report_id: string;
  listing_id: string;
  reporter_id: string;
  reporter_name: string;
  resolved_by_admin_id: string | null;
  reason: ReportReason;
  description: string;
  created_at: Date;
  completed_at: Date | null;
  is_resolved: boolean;
  admin_response: string | null;
  card_name: string;
  listing_status: string;
  asking_price_uah: string;
  condition: CardCondition;
  is_graded: boolean;
  seller_name: string;
  inspection_photos: string[];
  set_code: string;
  set_name: string;
  card_id: string;
  rarity: string | null;
  base_image_url: string | null;
  latest_price_uah: string | null;
  listed_at: Date;
};

function mapReport(row: ReportRow): ReportRecord {
  return {
    reportId: row.report_id,
    listingId: row.listing_id,
    reporterId: row.reporter_id,
    reporterName: row.reporter_name,
    resolvedByAdminId: row.resolved_by_admin_id,
    reason: row.reason,
    description: row.description,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    completedAt: iso(row.completed_at),
    isResolved: row.is_resolved,
    adminResponse: row.admin_response,
    cardName: row.card_name,
    listingStatus: row.listing_status,
    askingPriceUAH: asNum(row.asking_price_uah) ?? 0,
    condition: row.condition,
    isGraded: row.is_graded,
    sellerName: row.seller_name,
    inspectionPhotos: row.inspection_photos ?? [],
    setCode: row.set_code,
    setName: row.set_name,
    cardId: row.card_id,
    rarity: row.rarity,
    baseImageUrl: row.base_image_url,
    latestPriceUAH: asNum(row.latest_price_uah),
    listedAt: iso(row.listed_at) ?? new Date(0).toISOString(),
  };
}

const REPORT_SELECT = `
  SELECT r.report_id, r.listing_id, r.reporter_id, u.user_name AS reporter_name,
         r.resolved_by_admin_id, r.reason, r.description, r.created_at, r.completed_at, r.is_resolved, r.admin_response,
         c.card_name, l.status AS listing_status,
         l.asking_price_uah, pi.condition, pi.is_graded,
         seller.user_name AS seller_name,
         l.inspection_photos, c.set_code, cs.set_name, c.card_id, c.rarity, c.base_image_url,
         price.latest_price_uah, l.listed_at
  FROM reports r
  JOIN users u ON u.id = r.reporter_id
  JOIN listings l ON l.listing_id = r.listing_id
  JOIN users seller ON seller.id = l.seller_id
  JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
  JOIN cards c ON c.card_id = pi.card_id
  JOIN card_sets cs ON cs.set_code = c.set_code
  ${LATEST_PRICE_JOIN}
`;

export async function insertReport(
  db: Db,
  input: { listingId: string; reporterId: string; reason: ReportReason; description: string },
): Promise<ReportRecord> {
  const { rows } = await db.query<{ report_id: string }>(
    `INSERT INTO reports (listing_id, reporter_id, reason, description)
     VALUES ($1, $2, $3, $4)
     RETURNING report_id`,
    [input.listingId, input.reporterId, input.reason, input.description],
  );
  const report = await findReportById(db, rows[0].report_id);
  if (!report) throw new Error('Report insert did not return a row');
  return report;
}

export async function findReportById(db: Db, reportId: string): Promise<ReportRecord | null> {
  const { rows } = await db.query<ReportRow>(`${REPORT_SELECT} WHERE r.report_id = $1`, [reportId]);
  return rows[0] ? mapReport(rows[0]) : null;
}

export async function lockReport(db: Db, reportId: string): Promise<ReportRecord | null> {
  const locked = await db.query<{ report_id: string }>(
    `SELECT report_id FROM reports WHERE report_id = $1 FOR UPDATE`,
    [reportId],
  );
  if (!locked.rows[0]) return null;
  return findReportById(db, reportId);
}

export async function listReports(db: Db, resolved?: boolean): Promise<ReportRecord[]> {
  const { rows } = await db.query<ReportRow>(
    `${REPORT_SELECT}
     WHERE ($1::boolean IS NULL OR r.is_resolved = $1)
     ORDER BY r.is_resolved ASC, r.created_at ASC
     LIMIT 200`,
    [resolved ?? null],
  );
  return rows.map(mapReport);
}

export async function listReportsForReporter(db: Db, reporterId: string): Promise<ReportRecord[]> {
  const { rows } = await db.query<ReportRow>(
    `${REPORT_SELECT}
     WHERE r.reporter_id = $1
     ORDER BY r.created_at DESC`,
    [reporterId],
  );
  return rows.map(mapReport);
}

export async function resolveReportRow(
  db: Db,
  reportId: string,
  adminId: string,
  response: string,
): Promise<void> {
  await db.query(
    `UPDATE reports
     SET is_resolved = TRUE, resolved_by_admin_id = $2, completed_at = NOW(), admin_response = $3
     WHERE report_id = $1`,
    [reportId, adminId, response],
  );
}
