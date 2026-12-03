import bcrypt from 'bcrypt';
import { CONDITION_FACTOR, GRADED_PREMIUM, TARGET_COMMISSION_RATE } from '../config/constants';
import { AppError } from '../utils/errors';
import { round2 } from '../utils/money';
import type {
  AdminLevel,
  CardCondition,
  EscrowStatus,
  ListingStatus,
  ShippingStatus,
  UserRecord,
} from './types';

export class User {
  email: string;

  constructor(public readonly record: UserRecord) {
    this.email = record.email;
  }

  async authenticate(password: string): Promise<boolean> {
    return bcrypt.compare(password, this.record.passwordHash);
  }

  updateProfile(email: string): void {
    const next = email.trim().toLowerCase();
    if (!next.includes('@')) {
      throw new AppError(422, 'INVALID_EMAIL', 'Enter a valid email address');
    }
    this.email = next;
  }
}

export class RegisteredUser extends User {
  constructor(record: UserRecord) {
    super(record);
    if (record.roleType !== 'RegisteredUser') {
      throw new AppError(403, 'FORBIDDEN', 'A collector account is required');
    }
  }

  private assertCanTrade(): void {
    if (this.record.isBanned) throw new AppError(403, 'BANNED', 'This account is banned');
  }

  createPortfolio(): void {
    this.assertCanTrade();
  }

  listCardForSale(): void {
    this.assertCanTrade();
  }

  executePurchase(): void {
    this.assertCanTrade();
  }

  reportListing(): void {
    this.assertCanTrade();
  }
}

const ADMIN_RANK: Record<AdminLevel, number> = {
  Moderator: 1,
  Administrator: 2,
  Super_Admin: 3,
};

export class Admin extends User {
  readonly adminLevel: AdminLevel;

  constructor(record: UserRecord) {
    super(record);
    if (record.roleType !== 'Admin' || !record.adminLevel) {
      throw new AppError(403, 'FORBIDDEN', 'An administrator account is required');
    }
    this.adminLevel = record.adminLevel;
  }

  private assertLevel(minimum: AdminLevel, action: string): void {
    if (ADMIN_RANK[this.adminLevel] < ADMIN_RANK[minimum]) {
      throw new AppError(403, 'FORBIDDEN', `Your admin level cannot ${action}`);
    }
  }

  banUser(): void {
    this.assertLevel('Super_Admin', 'ban users');
  }

  unbanUser(): void {
    this.assertLevel('Super_Admin', 'unban users');
  }

  resolveReport(): void {
    this.assertLevel('Moderator', 'resolve reports');
  }

  removeListing(): void {
    this.assertLevel('Moderator', 'remove listings');
  }

  overridePrice(): void {
    this.assertLevel('Administrator', 'override prices');
  }

  addCardToCatalog(): void {
    this.assertLevel('Administrator', 'add cards to the catalog');
  }
}

export function asRegisteredUser(record: UserRecord): RegisteredUser {
  return new RegisteredUser(record);
}

export function asAdmin(record: UserRecord): Admin {
  return new Admin(record);
}

export class Portfolio {
  constructor(private items: { id: string; value: number }[]) {}

  get itemCount(): number {
    return this.items.length;
  }

  get totalPortfolioValue(): number {
    return this.calculateTotalValue();
  }

  calculateTotalValue(): number {
    return round2(this.items.reduce((sum, item) => sum + item.value, 0));
  }

  addItem(item: { id: string; value: number }): void {
    if (this.items.some((existing) => existing.id === item.id)) {
      throw new AppError(409, 'DUPLICATE_ITEM', 'That item is already in the portfolio');
    }
    this.items.push(item);
  }

  removeItem(itemId: string): void {
    const index = this.items.findIndex((item) => item.id === itemId);
    if (index < 0) throw new AppError(404, 'NOT_FOUND', 'Portfolio item not found');
    this.items.splice(index, 1);
  }
}

export class PortfolioItem {
  condition: CardCondition;
  isGraded: boolean;
  listed: boolean;

  constructor(input: { condition: CardCondition; isGraded: boolean; listed: boolean; sold: boolean }) {
    this.condition = input.condition;
    this.isGraded = input.isGraded;
    this.listed = input.listed;
    this.sold = input.sold;
  }

  sold: boolean;

  markAsListed(): void {
    if (this.sold) throw new AppError(409, 'ITEM_SOLD', 'A sold copy cannot be listed again from this row');
    if (this.listed) throw new AppError(409, 'ALREADY_LISTED', 'This item already has an active listing');
    this.listed = true;
  }

  updateCondition(condition: CardCondition, isGraded: boolean): void {
    if (this.listed) {
      throw new AppError(409, 'ITEM_LISTED', 'Cancel the active listing before changing condition');
    }
    if (this.sold) throw new AppError(409, 'ITEM_SOLD', 'A sold copy keeps the condition it was sold in');
    this.condition = condition;
    this.isGraded = isGraded;
  }

  static valuation(latestPriceUAH: number | null, condition: CardCondition, isGraded: boolean): number {
    if (latestPriceUAH == null) return 0;
    const factor = CONDITION_FACTOR[condition] * (isGraded ? GRADED_PREMIUM : 1);
    return round2(latestPriceUAH * factor);
  }
}

export class Listing {
  static targetCommissionRate = TARGET_COMMISSION_RATE;
  askingPriceUAH: number;
  status: ListingStatus;

  constructor(askingPriceUAH: number, status: ListingStatus = 'Active') {
    if (!(askingPriceUAH > 0)) throw new AppError(422, 'INVALID_PRICE', 'Asking price must be greater than zero');
    this.askingPriceUAH = round2(askingPriceUAH);
    this.status = status;
  }

  static calculateFee(price: number): number {
    return round2(price * Listing.targetCommissionRate);
  }

  get isAvailable(): boolean {
    return this.status === 'Active';
  }

  get sellerNetProceedsUAH(): number {
    return round2(this.askingPriceUAH * (1 - Listing.targetCommissionRate));
  }

  publish(): void {
    if (this.status !== 'Active' && this.status !== 'Cancelled') {
      throw new AppError(409, 'LISTING_NOT_PUBLISHABLE', 'Only a new or cancelled listing can be published');
    }
    this.status = 'Active';
  }

  cancel(): void {
    if (this.status !== 'Active') {
      throw new AppError(409, 'LISTING_NOT_CANCELLABLE', 'Only an active listing can be cancelled');
    }
    this.status = 'Cancelled';
  }

  release(): void {
    if (this.status !== 'Sold') {
      throw new AppError(409, 'LISTING_NOT_RELEASABLE', 'Only a sold listing can be released after a return');
    }
    this.status = 'Active';
  }
}

/** What settling an escrow pays out: the commission rate in force, KOLODA's fee and the seller's share. */
export type Settlement = { commissionRate: number; commissionUAH: number; sellerPayoutUAH: number };

export class EscrowTransaction {
  amount: number;
  escrowStatus: EscrowStatus;
  /** Set by captureSettlement; null until the escrow is settled. */
  settlement: Settlement | null = null;

  constructor(amount: number, escrowStatus: EscrowStatus = 'Pre_Authorized') {
    if (!(amount > 0)) throw new AppError(422, 'INVALID_AMOUNT', 'Escrow amount must be greater than zero');
    this.amount = round2(amount);
    this.escrowStatus = escrowStatus;
  }

  get isSettled(): boolean {
    return this.escrowStatus === 'Settled';
  }

  preAuthorizeHold(): void {
    if (this.escrowStatus !== 'Pre_Authorized') {
      throw new AppError(409, 'ESCROW_STATE', 'Funds can only be locked from a pre-authorized hold');
    }
    this.escrowStatus = 'Funds_Locked';
  }

  /** Releases the locked funds: KOLODA keeps Listing.targetCommissionRate of the amount and the seller gets the rest. */
  captureSettlement(): Settlement {
    if (this.escrowStatus !== 'Funds_Locked') {
      throw new AppError(409, 'ESCROW_STATE', 'Only locked funds can be settled');
    }
    this.escrowStatus = 'Settled';
    const commissionUAH = Listing.calculateFee(this.amount);
    this.settlement = {
      commissionRate: Listing.targetCommissionRate,
      commissionUAH,
      sellerPayoutUAH: round2(this.amount - commissionUAH),
    };
    return this.settlement;
  }

  voidAndRefund(): void {
    if (this.escrowStatus !== 'Funds_Locked') {
      throw new AppError(409, 'ESCROW_STATE', 'Only locked funds can be refunded');
    }
    this.escrowStatus = 'Refunded';
  }

}

export class Shipment {
  shippingStatus: ShippingStatus;

  constructor(shippingStatus: ShippingStatus) {
    this.shippingStatus = shippingStatus;
  }

  processWebPayload(next: ShippingStatus): void {
    if (next === 'Delivered') {
      this.confirmDelivery();
      return;
    }
    const allowed: Record<ShippingStatus, ShippingStatus[]> = {
      Pending: ['On_The_Way', 'Returned'],
      On_The_Way: ['Returned'],
      Delivered: [],
      Returned: [],
    };
    if (!allowed[this.shippingStatus].includes(next)) {
      throw new AppError(
        409,
        'SHIPMENT_STATE',
        `Cannot move a ${this.shippingStatus.replaceAll('_', ' ')} parcel to ${next.replaceAll('_', ' ')}`,
      );
    }
    this.shippingStatus = next;
  }

  /** Only a dispatched parcel can arrive: confirming a Pending one would settle escrow before anything was shipped. */
  confirmDelivery(): void {
    if (this.shippingStatus === 'Pending') {
      throw new AppError(409, 'SHIPMENT_NOT_DISPATCHED', 'The seller has not dispatched this parcel yet, so it cannot be confirmed as delivered');
    }
    if (this.shippingStatus !== 'On_The_Way') {
      throw new AppError(409, 'SHIPMENT_STATE', 'This parcel can no longer be marked delivered');
    }
    this.shippingStatus = 'Delivered';
  }
}

export class CardSet {
  constructor(
    public readonly setCode: string,
    public readonly totalCardsInSet: number,
  ) {}

  getCompletionPercentage(ownedCount: number): number {
    if (this.totalCardsInSet <= 0) return 0;
    return round2((ownedCount / this.totalCardsInSet) * 100);
  }

  addCardToCatalog(card: { setCode: string; cardName: string }): void {
    if (card.setCode !== this.setCode) {
      throw new AppError(422, 'SET_MISMATCH', 'The card does not belong to this set');
    }
    if (!card.cardName.trim()) throw new AppError(422, 'INVALID_CARD', 'Card name is required');
  }
}

export class Card {
  constructor(
    public readonly cardId: string,
    private readonly prices: { priceUAH: number; recordedAt: string; dataProvider: string }[],
  ) {}

  getLatestPriceUAH(): number | null {
    return this.prices[0]?.priceUAH ?? null;
  }

  fetchMarketTrend(): { priceUAH: number; recordedAt: string; dataProvider: string; priceChangePercent: number | null }[] {
    return this.prices.map((point, index) => {
      const prior = this.prices[index + 1]?.priceUAH ?? null;
      const history = new PriceHistory(point.priceUAH, prior);
      return { ...point, priceChangePercent: history.calculateChange() };
    });
  }
}

export class PriceHistory {
  constructor(
    public readonly priceUAH: number,
    public readonly priorPriceUAH: number | null,
  ) {}

  get priceChangePercent(): number | null {
    return this.calculateChange();
  }

  calculateChange(): number | null {
    if (this.priorPriceUAH == null || this.priorPriceUAH === 0) return null;
    return round2(((this.priceUAH - this.priorPriceUAH) / this.priorPriceUAH) * 100);
  }
}

export class Report {
  resolvedByAdminId: string | null;
  isResolved: boolean;

  constructor(isResolved: boolean, resolvedByAdminId: string | null = null) {
    this.isResolved = isResolved;
    this.resolvedByAdminId = resolvedByAdminId;
  }

  assignToAdmin(adminId: string): void {
    if (this.isResolved) throw new AppError(409, 'REPORT_CLOSED', 'This report is already resolved');
    this.resolvedByAdminId = adminId;
  }

  resolve(): void {
    if (this.isResolved) throw new AppError(409, 'REPORT_CLOSED', 'This report is already resolved');
    if (!this.resolvedByAdminId) throw new AppError(422, 'REPORT_UNASSIGNED', 'Assign an admin before resolving');
    this.isResolved = true;
  }
}

export function priceChangePercent(latest: number | null, previous: number | null): number | null {
  if (latest == null) return null;
  return new PriceHistory(latest, previous).calculateChange();
}
