export type RoleType = 'RegisteredUser' | 'Admin';
export type AdminLevel = 'Moderator' | 'Administrator' | 'Super_Admin';
export type CardCondition = 'Mint' | 'Lightly_Played' | 'Heavily_Played' | 'Damaged';
export type PriceSort = 'price_desc' | 'price_asc' | 'change_asc' | 'change_desc';

/** Labels live in the i18n dictionaries under `sorts`. */
export const PRICE_SORTS: PriceSort[] = ['price_desc', 'price_asc', 'change_asc', 'change_desc'];
export type ListingStatus = 'Active' | 'Sold' | 'Cancelled';
export type EscrowStatus = 'Pre_Authorized' | 'Funds_Locked' | 'Settled' | 'Refunded';
export type ShippingStatus = 'Pending' | 'On_The_Way' | 'Delivered' | 'Returned';
export type ReportReason = 'Spam' | 'Prohibited_Item' | 'Fraud_Suspicion' | 'Falsified_Condition';

export type PageMeta = { page: number; limit: number; total: number };

export type ApiSuccess<T> = {
  success: true;
  message: string;
  data: T;
  meta?: PageMeta;
};

export type ApiFailure = {
  success: false;
  message: string;
  /** `details` lists field errors, except a cooldown error (RESET_COOLDOWN), which says how long to wait. */
  error?: { code: string; details?: { path: string; message: string }[] | { retryAfterSeconds?: number } };
};

export type AuthUser = {
  id: string;
  email: string;
  createdAt: string;
  roleType: RoleType;
  isBanned: boolean;
  userName: string | null;
  totalSalesCount: number;
  adminLevel: AdminLevel | null;
  portfolio: { id: string; totalPortfolioValue: number; itemCount: number } | null;
};

export type CardSummary = {
  cardId: string;
  setCode: string;
  setName: string;
  releaseDate: string | null;
  totalCardsInSet: number;
  cardName: string;
  rarity: string | null;
  hitPoints: number;
  manaCost: number;
  baseImageUrl: string | null;
  externalApiId: string | null;
  latestPriceUAH: number | null;
  previousPriceUAH: number | null;
  priceChangePercent: number | null;
};

export type PricePoint = {
  priceUAH: number;
  recordedAt: string;
  dataProvider: string;
  priceChangePercent: number | null;
};

export type CardDetail = CardSummary & {
  marketTrend: PricePoint[];
  setCompletion: {
    setCode: string;
    setName: string;
    totalCardsInSet: number;
    ownedCount: number;
    completionPercentage: number | null;
  } | null;
};

export type CardGame = 'pokemon' | 'onepiece' | 'magic';

export type CardSetSummary = {
  setCode: string;
  setName: string;
  game: CardGame;
  releaseDate: string | null;
  totalCardsInSet: number;
  cardCount: number;
};

export type Listing = {
  listingId: string;
  sellerId: string;
  sellerName: string;
  sellerSalesCount: number;
  portfolioItemId: string;
  askingPriceUAH: number;
  listedAt: string;
  status: ListingStatus;
  inspectionPhotos: string[];
  condition: CardCondition;
  isGraded: boolean;
  cardId: string;
  cardName: string;
  rarity: string | null;
  hitPoints: number;
  manaCost: number;
  baseImageUrl: string | null;
  setCode: string;
  setName: string;
  latestPriceUAH: number | null;
  previousPriceUAH: number | null;
  feeUAH: number;
  sellerNetProceedsUAH: number;
  isAvailable: boolean;
  priceChangePercent: number | null;
};

export type PortfolioItem = {
  id: string;
  portfolioId: string;
  cardId: string;
  condition: CardCondition;
  isGraded: boolean;
  photoUrls: string[];
  addedAt: string;
  cardName: string;
  rarity: string | null;
  hitPoints: number;
  manaCost: number;
  baseImageUrl: string | null;
  setCode: string;
  setName: string;
  latestPriceUAH: number | null;
  previousPriceUAH: number | null;
  isListed: boolean;
  isSold: boolean;
  /** The item's Active listing, so it can be taken off the marketplace from the portfolio. */
  activeListingId: string | null;
  valuationUAH: number;
};

export type Portfolio = {
  portfolioId: string;
  totalPortfolioValue: number;
  itemCount: number;
  items: PortfolioItem[];
};

export type Order = {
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
  /** KOLODA's 2.5% and the seller's share: recorded at settlement, or what settlement would record now. */
  commissionUAH: number;
  sellerPayoutUAH: number;
  commissionRecorded: boolean;
  /** When an order still waiting for dispatch is cancelled automatically (72 hours after purchase); null otherwise. */
  dispatchDeadline: string | null;
  role: 'buyer' | 'seller';
};

export type ScanExtraction = {
  cardName: string;
  collectorNumber: string;
  setCode: string;
  rarity: string;
  confidence: number;
};

export type ScanMatch = {
  /** 0..1 catalog match score from name similarity, collector number, set, and rarity. */
  matchConfidence: number;
  confident: boolean;
  card: {
    cardId: string;
    cardName: string;
    setCode: string;
    setName: string;
    rarity: string | null;
    hitPoints: number;
    manaCost: number;
    baseImageUrl: string | null;
    externalApiId: string | null;
    latestPriceUAH: number | null;
    priceChangePercent: number | null;
  };
};

export type ScanResult = {
  matches: ScanMatch[];
  cached: boolean;
  scansLeft: number;
};

export type Report = {
  reportId: string;
  listingId: string;
  reporterId: string;
  reporterName: string;
  /** Only in the moderators' view; a reporter's own list leaves it out. */
  resolvedByAdminId?: string | null;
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

export type AdminOverview = {
  collectors: number;
  activeListings: number;
  openReports: number;
  lockedVolumeUAH: number;
  commissionEarnedUAH: number;
  recentAlerts: number;
};

export type PublicUser = Omit<AuthUser, 'portfolio'>;

/** One alert on the admin desk; repeats for the same order are merged and counted in `times`. */
export type AdminAlert = {
  id: string;
  alertType: string;
  message: string;
  payload: Record<string, unknown> | null;
  createdAt: string | null;
  times: number;
  cardName: string | null;
  amountUAH: number | null;
  escrowStatus: EscrowStatus | null;
  shippingStatus: ShippingStatus | null;
  trackingNumber: string | null;
};

export const CONDITIONS: CardCondition[] = ['Mint', 'Lightly_Played', 'Heavily_Played', 'Damaged'];
export const REPORT_REASONS: ReportReason[] = ['Spam', 'Prohibited_Item', 'Fraud_Suspicion', 'Falsified_Condition'];

export type PortfolioHistory = {
  days: number;
  points: { date: string; valueUAH: number }[];
  startValueUAH: number;
  endValueUAH: number;
  changeUAH: number;
  marketChangeUAH: number | null;
  marketChangePercent: number | null;
  /** Some days were valued with synthetic back-fill or rarity estimates instead of recorded market prices. */
  usesEstimatedPrices: boolean;
};
