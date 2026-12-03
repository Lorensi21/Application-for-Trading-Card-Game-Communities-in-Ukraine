export type RoleType = 'RegisteredUser' | 'Admin';
export type AdminLevel = 'Moderator' | 'Administrator' | 'Super_Admin';
export type ListingStatus = 'Active' | 'Sold' | 'Cancelled';
export type EscrowStatus = 'Pre_Authorized' | 'Funds_Locked' | 'Settled' | 'Refunded';
export type ShippingStatus = 'Pending' | 'On_The_Way' | 'Delivered' | 'Returned';
export type ReportReason = 'Spam' | 'Prohibited_Item' | 'Fraud_Suspicion' | 'Falsified_Condition';
export type CardCondition = 'Mint' | 'Lightly_Played' | 'Heavily_Played' | 'Damaged';
export type PriceSort = 'price_desc' | 'price_asc' | 'change_asc' | 'change_desc';

export type UserRecord = {
  id: string;
  email: string;
  createdAt: string;
  passwordHash: string;
  roleType: RoleType;
  isBanned: boolean;
  userName: string | null;
  totalSalesCount: number;
  adminLevel: AdminLevel | null;
};
