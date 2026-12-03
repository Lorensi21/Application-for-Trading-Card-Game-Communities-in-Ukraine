import type { EscrowStatus, ShippingStatus } from '../domain/types';
import { asNum, iso } from '../utils/money';
import type { Db } from '../utils/transaction';

export type EscrowRecord = {
  transactionId: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  escrowStatus: EscrowStatus;
  createdAt: string;
  completedAt: string | null;
  amount: number;
  /** Recorded at settlement; null while the escrow is open or after a refund. */
  commissionRate: number | null;
  commissionUAH: number | null;
  sellerPayoutUAH: number | null;
};

type EscrowRow = {
  transaction_id: string;
  listing_id: string;
  buyer_id: string;
  seller_id: string;
  escrow_status: EscrowStatus;
  created_at: Date;
  completed_at: Date | null;
  amount: string;
  commission_rate: string | null;
  commission_uah: string | null;
  seller_payout_uah: string | null;
};

const ESCROW_COLUMNS = `transaction_id, listing_id, buyer_id, seller_id, escrow_status, created_at, completed_at, amount,
  commission_rate, commission_uah, seller_payout_uah`;

function mapEscrow(row: EscrowRow): EscrowRecord {
  return {
    transactionId: row.transaction_id,
    listingId: row.listing_id,
    buyerId: row.buyer_id,
    sellerId: row.seller_id,
    escrowStatus: row.escrow_status,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    completedAt: iso(row.completed_at),
    amount: asNum(row.amount) ?? 0,
    commissionRate: asNum(row.commission_rate),
    commissionUAH: asNum(row.commission_uah),
    sellerPayoutUAH: asNum(row.seller_payout_uah),
  };
}

/** The listing's current (not refunded) escrow and its tracking number, if it has been bought. */
export async function findLiveEscrowByListing(db: Db, listingId: string): Promise<(EscrowRecord & { trackingNumber: string }) | null> {
  const { rows } = await db.query<EscrowRow & { tracking_number: string }>(
    `SELECT e.transaction_id, e.listing_id, e.buyer_id, e.seller_id, e.escrow_status, e.created_at, e.completed_at, e.amount,
            e.commission_rate, e.commission_uah, e.seller_payout_uah, s.tracking_number
     FROM escrow_transactions e
     JOIN shipments s ON s.transaction_id = e.transaction_id
     WHERE e.listing_id = $1 AND e.escrow_status <> 'Refunded'`,
    [listingId],
  );
  return rows[0] ? { ...mapEscrow(rows[0]), trackingNumber: rows[0].tracking_number } : null;
}

/** Whether any purchase, open or refunded, was ever made on this listing. */
export async function listingHasEscrowHistory(db: Db, listingId: string): Promise<boolean> {
  const { rowCount } = await db.query(`SELECT 1 FROM escrow_transactions WHERE listing_id = $1 LIMIT 1`, [listingId]);
  return (rowCount ?? 0) > 0;
}

export async function findEscrowById(db: Db, transactionId: string): Promise<EscrowRecord | null> {
  const { rows } = await db.query<EscrowRow>(
    `SELECT ${ESCROW_COLUMNS} FROM escrow_transactions WHERE transaction_id = $1`,
    [transactionId],
  );
  return rows[0] ? mapEscrow(rows[0]) : null;
}

export async function lockEscrow(db: Db, transactionId: string): Promise<EscrowRecord | null> {
  const { rows } = await db.query<EscrowRow>(
    `SELECT ${ESCROW_COLUMNS} FROM escrow_transactions WHERE transaction_id = $1 FOR UPDATE`,
    [transactionId],
  );
  return rows[0] ? mapEscrow(rows[0]) : null;
}

export async function insertEscrow(
  db: Db,
  input: { listingId: string; buyerId: string; sellerId: string; amount: number; escrowStatus: EscrowStatus },
): Promise<EscrowRecord> {
  const { rows } = await db.query<EscrowRow>(
    `INSERT INTO escrow_transactions (listing_id, buyer_id, seller_id, amount, escrow_status)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${ESCROW_COLUMNS}`,
    [input.listingId, input.buyerId, input.sellerId, input.amount, input.escrowStatus],
  );
  return mapEscrow(rows[0]);
}

export async function updateEscrowState(
  db: Db,
  transactionId: string,
  input: {
    escrowStatus: EscrowStatus;
    completedAt: Date | null;
    settlement?: { commissionRate: number; commissionUAH: number; sellerPayoutUAH: number } | null;
  },
): Promise<void> {
  await db.query(
    `UPDATE escrow_transactions
     SET escrow_status = $2, completed_at = $3, commission_rate = $4, commission_uah = $5, seller_payout_uah = $6
     WHERE transaction_id = $1`,
    [
      transactionId,
      input.escrowStatus,
      input.completedAt ? input.completedAt.toISOString() : null,
      input.settlement?.commissionRate ?? null,
      input.settlement?.commissionUAH ?? null,
      input.settlement?.sellerPayoutUAH ?? null,
    ],
  );
}

/**
 * Orders still waiting for the seller to dispatch (escrow locked, parcel Pending): all of one seller's, or every one older
 * than `olderThanHours`. Oldest first, capped so one sweep stays short.
 */
export async function listUndispatchedOrders(db: Db, filter: { sellerId?: string; olderThanHours?: number }): Promise<string[]> {
  const { rows } = await db.query<{ tracking_number: string }>(
    `SELECT s.tracking_number
     FROM escrow_transactions e
     JOIN shipments s ON s.transaction_id = e.transaction_id
     WHERE e.escrow_status = 'Funds_Locked'
       AND s.shipping_status = 'Pending'
       AND ($1::uuid IS NULL OR e.seller_id = $1)
       AND ($2::int IS NULL OR e.created_at < NOW() - make_interval(hours => $2))
     ORDER BY e.created_at
     LIMIT 200`,
    [filter.sellerId ?? null, filter.olderThanHours ?? null],
  );
  return rows.map((row) => row.tracking_number);
}

/** Who is on each side of an order and what it was for: what the sale and cancellation emails need. */
export async function findOrderParties(db: Db, transactionId: string) {
  const { rows } = await db.query<{
    amount: string;
    created_at: Date;
    tracking_number: string;
    card_name: string;
    buyer_email: string;
    buyer_name: string;
    seller_email: string;
    seller_name: string;
  }>(
    `SELECT e.amount, e.created_at, s.tracking_number, c.card_name,
            buyer.email AS buyer_email, buyer.user_name AS buyer_name,
            seller.email AS seller_email, seller.user_name AS seller_name
     FROM escrow_transactions e
     JOIN shipments s ON s.transaction_id = e.transaction_id
     JOIN listings l ON l.listing_id = e.listing_id
     JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
     JOIN cards c ON c.card_id = pi.card_id
     JOIN users buyer ON buyer.id = e.buyer_id
     JOIN users seller ON seller.id = e.seller_id
     WHERE e.transaction_id = $1`,
    [transactionId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    amountUAH: asNum(row.amount) ?? 0,
    createdAt: row.created_at,
    trackingNumber: row.tracking_number,
    cardName: row.card_name,
    buyer: { email: row.buyer_email, name: row.buyer_name },
    seller: { email: row.seller_email, name: row.seller_name },
  };
}

export type ShipmentRecord = {
  trackingNumber: string;
  transactionId: string;
  courierName: string;
  shippingStatus: ShippingStatus;
  createdAt: string;
  completedAt: string | null;
};

export async function findShipmentByTracking(db: Db, trackingNumber: string): Promise<ShipmentRecord | null> {
  const { rows } = await db.query<{
    tracking_number: string;
    transaction_id: string;
    courier_name: string;
    shipping_status: ShippingStatus;
    created_at: Date;
    completed_at: Date | null;
  }>(
    `SELECT tracking_number, transaction_id, courier_name, shipping_status, created_at, completed_at
     FROM shipments WHERE tracking_number = $1`,
    [trackingNumber],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    trackingNumber: row.tracking_number,
    transactionId: row.transaction_id,
    courierName: row.courier_name,
    shippingStatus: row.shipping_status,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    completedAt: iso(row.completed_at),
  };
}

export async function lockShipment(db: Db, trackingNumber: string): Promise<ShipmentRecord | null> {
  const { rows } = await db.query<{
    tracking_number: string;
    transaction_id: string;
    courier_name: string;
    shipping_status: ShippingStatus;
    created_at: Date;
    completed_at: Date | null;
  }>(
    `SELECT tracking_number, transaction_id, courier_name, shipping_status, created_at, completed_at
     FROM shipments WHERE tracking_number = $1 FOR UPDATE`,
    [trackingNumber],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    trackingNumber: row.tracking_number,
    transactionId: row.transaction_id,
    courierName: row.courier_name,
    shippingStatus: row.shipping_status,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    completedAt: iso(row.completed_at),
  };
}

export async function insertShipment(db: Db, trackingNumber: string, transactionId: string): Promise<void> {
  await db.query(
    `INSERT INTO shipments (tracking_number, transaction_id, shipping_status) VALUES ($1, $2, 'Pending')`,
    [trackingNumber, transactionId],
  );
}

export async function updateShipmentStatus(
  db: Db,
  trackingNumber: string,
  status: ShippingStatus,
  completedAt: Date | null,
): Promise<void> {
  await db.query(
    `UPDATE shipments SET shipping_status = $2, completed_at = $3 WHERE tracking_number = $1`,
    [trackingNumber, status, completedAt ? completedAt.toISOString() : null],
  );
}

export type OrderRecord = {
  transactionId: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  buyerName: string;
  sellerName: string;
  escrowStatus: EscrowStatus;
  isSettled: boolean;
  createdAt: string;
  completedAt: string | null;
  amount: number;
  trackingNumber: string;
  courierName: string;
  shippingStatus: ShippingStatus;
  shipmentCompletedAt: string | null;
  cardId: string;
  cardName: string;
  baseImageUrl: string | null;
  askingPriceUAH: number;
  /** Recorded at settlement; null until then. */
  commissionUAH: number | null;
  sellerPayoutUAH: number | null;
  role: 'buyer' | 'seller';
};

export async function listOrdersForUser(db: Db, userId: string): Promise<OrderRecord[]> {
  const { rows } = await db.query<{
    transaction_id: string;
    listing_id: string;
    buyer_id: string;
    seller_id: string;
    buyer_name: string;
    seller_name: string;
    escrow_status: EscrowStatus;
    created_at: Date;
    completed_at: Date | null;
    amount: string;
    tracking_number: string;
    courier_name: string;
    shipping_status: ShippingStatus;
    shipment_completed_at: Date | null;
    card_id: string;
    card_name: string;
    base_image_url: string | null;
    asking_price_uah: string;
    commission_uah: string | null;
    seller_payout_uah: string | null;
  }>(
    `SELECT
       e.transaction_id, e.listing_id, e.buyer_id, e.seller_id, e.commission_uah, e.seller_payout_uah,
       buyer.user_name AS buyer_name, seller.user_name AS seller_name,
       e.escrow_status, e.created_at, e.completed_at, e.amount,
       s.tracking_number, s.courier_name, s.shipping_status, s.completed_at AS shipment_completed_at,
       c.card_id, c.card_name, c.base_image_url, l.asking_price_uah
     FROM escrow_transactions e
     JOIN shipments s ON s.transaction_id = e.transaction_id
     JOIN listings l ON l.listing_id = e.listing_id
     JOIN portfolio_items pi ON pi.id = l.portfolio_item_id
     JOIN cards c ON c.card_id = pi.card_id
     JOIN users buyer ON buyer.id = e.buyer_id
     JOIN users seller ON seller.id = e.seller_id
     WHERE e.buyer_id = $1 OR e.seller_id = $1
     ORDER BY e.created_at DESC`,
    [userId],
  );
  return rows.map((row) => ({
    transactionId: row.transaction_id,
    listingId: row.listing_id,
    buyerId: row.buyer_id,
    sellerId: row.seller_id,
    buyerName: row.buyer_name,
    sellerName: row.seller_name,
    escrowStatus: row.escrow_status,
    isSettled: row.escrow_status === 'Settled',
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    completedAt: iso(row.completed_at),
    amount: asNum(row.amount) ?? 0,
    trackingNumber: row.tracking_number,
    courierName: row.courier_name,
    shippingStatus: row.shipping_status,
    shipmentCompletedAt: iso(row.shipment_completed_at),
    cardId: row.card_id,
    cardName: row.card_name,
    baseImageUrl: row.base_image_url,
    askingPriceUAH: asNum(row.asking_price_uah) ?? 0,
    commissionUAH: asNum(row.commission_uah),
    sellerPayoutUAH: asNum(row.seller_payout_uah),
    role: row.buyer_id === userId ? 'buyer' : 'seller',
  }));
}
