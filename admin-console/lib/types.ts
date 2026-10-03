export type Role = "user" | "service_provider" | "admin";

export interface SessionUser {
  id: string;
  phone: string | null;
  email: string | null;
  name: string;
  role: Role;
}

export type Cursor = string | null;

export type AccessMode = "open" | "subscribers_only";
export type VerificationState = "unverified" | "pending" | "approved" | "rejected";

/** Admin-set prices in whole coins. null = not priced, so the feature isn't offered (never free). */
export interface Pricing {
  audioPerMinute: number | null;
  videoPerMinute: number | null;
  chatPerMinute: number | null;
  subscriptionWeekly: number | null;
}

/** The platform's cut of each stream, as a whole percent. */
export interface Commission {
  audio: number;
  video: number;
  chat: number;
  subscription: number;
  content: number;
}

/** Seconds one timed price buys, charged as each block starts (60 = per minute). */
export interface BillingBlocks {
  audio: number;
  video: number;
  chat: number;
}

/** `GET /api/admin/pricing` — what every creator follows unless overridden. */
export interface PlatformPricing {
  pricing: Pricing;
  commission: Commission;
  billingBlockSeconds: BillingBlocks;
  /** Days one subscription payment buys. */
  subscriptionPeriodDays: number;
  updatedAt: string | null;
}

/** `GET /api/admin/coins` — what users pay per coin (prices every pack), beside what creators
 * are paid per coin on withdrawal (set on the payout policy; read-only here). */
export interface CoinSettings {
  /** What users pay: `amountMinor` paise buys `credits` coins (₹100 buys 1200 → 10000 / 1200). */
  purchaseRate: { amountMinor: number; credits: number };
  /** What a creator's withdrawal pays: `amountMinor` paise per `credits` coins (PayoutPolicy.payoutRate). */
  withdrawalRate: { credits: number; amountMinor: number };
  currency: string;
  /** `customPrice`: the admin fixed this pack's price (a deal); otherwise it follows `purchaseRate`. */
  packages: { id: string; credits: number; amountMinor: number; customPrice: boolean; regularAmountMinor: number; currency: string }[];
  updatedAt: string | null;
}

export interface AccessRules {
  audio: AccessMode;
  video: AccessMode;
  chat: AccessMode;
}

export interface Availability {
  acceptingCalls: boolean;
  acceptingChats: boolean;
}

export interface MediaView {
  url: string;
  expiresIn: number;
  mediaId: string;
  kind: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  expiresAt: string | null;
}

/* ---------- Admin: creator list + detail ---------- */

/** Matches `serializeCreator` in backend `moderationService.js` — the shape common to the
 * creator list, and the response of the suspend/restore actions. */
export interface CreatorSummary {
  userId: string;
  live: boolean;
  stats: { subscriberCount: number; contentCount: number };
  name: string | null;
  phone: string | null;
  displayName: string | null;
  bio: string | null;
  gender: string | null;
  languages: string[];
  categories: string[];
  pricing: Pricing;
  verification: {
    state: VerificationState;
    voiceSampleId: string | null;
    rejectionReason: string | null;
    reviewedAt: string | null;
  };
  profilePhotoId: string | null;
  updatedAt: string | null;
}

/** `GET /api/admin/creators` (`listCreatorsEnriched`) adds live-presence and money fields
 * on top of `CreatorSummary`. */
export interface AdminCreator extends CreatorSummary {
  online: boolean;
  inCall: boolean;
  inChat: boolean;
  walletBalance: number;
  earningsTotal: number;
}

export type CreatorSort = "recent" | "subscribers" | "earnings" | "wallet";

export interface EarningsTotals {
  calls: number;
  chat: number;
  content: number;
  subscriptions: number;
  total: number;
}

export interface LiveSessionDetail {
  callId?: string;
  sessionId?: string;
  threadId?: string;
  callType?: "audio" | "video";
  status: string;
  startedAt: string | null;
  minutesBilled: number;
  ratePerMinuteSnapshot: number;
  otherPartyId: string;
}

export interface LiveStatus {
  online: boolean;
  call: LiveSessionDetail | null;
  chat: LiveSessionDetail | null;
}

/** Matches `serializeOwnProfile` in backend `providerProfileService.js` — the shape returned
 * by the profile/pricing/access/availability override endpoints. */
export interface CreatorProfile {
  userId: string;
  name: string | null;
  displayName: string | null;
  bio: string | null;
  profilePhotoId: string | null;
  coverPhotoId: string | null;
  gender: "female" | "male" | "other" | null;
  dateOfBirth: string | null;
  age: number | null;
  languages: string[];
  categories: string[];
  pricing: Pricing;
  access: AccessRules;
  availability: Availability;
  verification: {
    state: VerificationState;
    voiceSampleId: string | null;
    reviewedAt: string | null;
    rejectionReason: string | null;
  };
  stats: { subscriberCount: number; contentCount: number; totalEarnedCredits: number };
  updatedAt: string | null;
}

/** `GET /api/admin/creators/:id` (`getCreatorDetail`) adds phone, live status and earnings
 * on top of `CreatorProfile`. */
export interface CreatorDetail extends CreatorProfile {
  /** Per-creator exceptions; null means the field follows the platform. */
  pricingOverride: Pricing;
  commission: Commission;
  commissionOverride: Record<keyof Commission, number | null>;
  billingBlockSeconds: BillingBlocks;
  billingBlockSecondsOverride: Record<keyof BillingBlocks, number | null>;
  subscriptionPeriodDays: number;
  subscriptionPeriodDaysOverride: number | null;
  phone: string | null;
  live: boolean;
  earnings: { balance: number; totals: EarningsTotals };
  liveStatus: LiveStatus;
}

/* ---------- Admin: users (plain `user` accounts) ---------- */

export type UserSort = "recent" | "spend";

/** `GET /api/admin/users` (`listUsers`) — read-only, no moderation action exists for a plain
 * `user` account today. */
export interface AdminUser {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  profilePhotoId: string | null;
  walletBalance: number;
  totalSpentCredits: number;
  createdAt: string;
}

/* ---------- Admin/creator: subscribers ---------- */

export type SubscriberSort = "recent" | "spend";

export interface SpendBreakdown {
  subscriptions: number;
  calls: number;
  chat: number;
  content: number;
}

/** One row of `GET /api/provider/me/subscribers` or the admin equivalent
 * `GET /api/admin/creators/:id/subscribers` — identical shape either way. */
export interface SubscriberRow {
  subscriptionId: string;
  user: { id: string; name: string | null };
  status: "active" | "cancelled" | "expired";
  priceCredits: number;
  startedAt: string;
  expiresAt: string;
  timesSubscribed: number;
  totalSpentCredits: number;
  spendBreakdown: SpendBreakdown;
}

export interface TopSpender {
  user: { id: string; name: string | null };
  totalSpentCredits: number;
}

export interface SubscribersResponse {
  subscribers: SubscriberRow[];
  nextCursor: Cursor;
  topSpenders: TopSpender[];
}

/* ---------- Admin: content ---------- */

export interface AdminContent {
  id: string;
  live: boolean;
  creatorId: string;
  caption: string | null;
  visibility: "public" | "subscribers" | "paid";
  priceCredits: number | null;
  mediaIds: string[];
  previewMediaId: string | null;
  moderationState: string;
  publishedAt: string | null;
  createdAt: string;
}

export interface PlatformStats {
  users: number;
  creators: number;
  liveCreators: number;
  suspendedCreators: number;
  content: { total: number; takenDown: number };
  activeSubscriptions: number;
  calls: number;
  chatSessions: number;
  creditsInCirculation: number;
  creatorEarnings: Omit<EarningsTotals, "total">;
}

/* ---------- Admin: derived dashboard insights ---------- */

export interface DashboardKpis {
  avgRevenuePerLiveCreator: number;
  avgSpendPerPayingUser: number;
  /** A fraction (0-1), e.g. 0.05 for 5% — not a whole-number percentage. */
  contentTakedownRate: number;
  avgCallMinutes: number;
  avgChatMinutes: number;
}

export interface TopEarnerToday {
  userId: string;
  name: string | null;
  profilePhotoId: string | null;
  earnedToday: number;
}

export interface HourlyActivityPoint {
  /** 0-23, UTC. */
  hour: number;
  count: number;
}

export interface DashboardInsights {
  kpis: DashboardKpis;
  topEarnersToday: TopEarnerToday[];
  hourlyActivity: HourlyActivityPoint[];
}

/* ---------- Bypass numbers ---------- */

export interface BypassNumber {
  id: string;
  phone: string;
  code: string;
  role: "user" | "service_provider";
  name: string;
  note: string | null;
  isActive: boolean;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ---------- Audit log ---------- */

export interface AuditLogRow {
  id: string;
  action: string;
  actorId: string | null;
  /** The acting user's name, falling back to their email for an admin — `null` for rows with
   * no actor (a `bypass_login`, where `phone` already identifies who signed in). */
  actorName: string | null;
  phone: string | null;
  meta: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

/* ---------- Bulk actions ---------- */

export interface BulkResult {
  succeeded: string[];
  failed: { id: string; error: string }[];
}

/* ---------- Analytics ---------- */

export type AnalyticsRange = "7d" | "30d" | "90d";

export interface EarningsDayPoint {
  date: string;
  calls: number;
  chat: number;
  content: number;
  subscriptions: number;
}

export interface ActivityDayPoint {
  date: string;
  calls: number;
  chatSessions: number;
  signups: number;
}

export interface AnalyticsResponse {
  range: AnalyticsRange;
  earnings: EarningsDayPoint[];
  activity: ActivityDayPoint[];
}

/* ---------- Payments (wallet top-ups) ---------- */

export type PaymentGatewayMode = "test" | "live";

export interface PaymentSettings {
  provider: string;
  mode: PaymentGatewayMode | null;
  /** Which modes have both a key id and secret set in the backend's environment — the
   * console disables switching into one that isn't in this list. */
  availableModes: PaymentGatewayMode[];
}

export type TopupOrderStatus = "created" | "paid" | "failed" | "refunded";

export interface TopupOrder {
  id: string;
  userId: string;
  packageId: string | null;
  credits: number;
  amountMinor: number;
  currency: string;
  provider: string;
  /** The provider's runtime mode (test/live) this order actually ran under, pinned at
   * creation time — independent of whatever mode is active right now. Null for a provider
   * (like `dev`) with no such concept. */
  mode: PaymentGatewayMode | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  status: TopupOrderStatus;
  paidAt: string | null;
  failureReason: string | null;
  refundId: string | null;
  refundedAt: string | null;
  createdAt: string;
}

/* ---------- Payouts (creator withdrawals) ---------- */

export type PayoutProvider = "manual" | "razorpayx";

export interface PayoutSettings {
  provider: PayoutProvider;
  /** Which providers are actually usable — manual always is; razorpayx only once its env vars
   * are set. The console disables switching into one that isn't in this list. */
  availableProviders: PayoutProvider[];
}

export interface PayoutPolicy {
  minimumCredits: number;
  /** What a creator is paid: `amountMinor` paise for every `credits` coins ("1200 coins = ₹50"). */
  payoutRate: { credits: number; amountMinor: number };
  /** Rounded per-coin value, kept for older app builds — the console uses payoutRate. */
  creditToMinor: number;
  currency: string;
  /** The platform's fee on each withdrawal, as a percent of its value (up to two decimals). */
  feePercent: number;
}

export type WithdrawalStatus = "pending" | "processing" | "paid" | "rejected" | "failed" | "cancelled";

export interface WithdrawalRequest {
  id: string;
  userId: string;
  credits: number;
  amountMinor: number;
  currency: string;
  provider: PayoutProvider;
  status: WithdrawalStatus;
  payoutMethodLabel: string;
  rejectionReason: string | null;
  requestedAt: string;
  settledAt: string | null;
}

/* ---------- Admin: push notifications ---------- */

export type PushType =
  | "call"
  | "call_voip"
  | "call_ended"
  | "chat_message"
  | "new_subscriber"
  | "subscription_expiring"
  | "withdrawal_update"
  | "new_content"
  | "test";

export type PushOutcome = "sent" | "no_devices" | "unconfigured" | "error";

export interface PushStatus {
  configured: boolean;
  provider: string;
  projectId: string | null;
  devices: { total: number; usersWithDevices: number; byPlatform: Record<string, number> };
  last7Days: {
    byOutcome: Partial<Record<PushOutcome, { sends: number; delivered: number; failed: number; pruned: number }>>;
    byType: { type: PushType; sends: number; delivered: number }[];
  };
}

export interface PushLogEntry {
  id: string;
  type: PushType;
  outcome: PushOutcome;
  user: { id: string; name: string; phone: string | null; role: string } | null;
  recipientCount: number;
  tokenCount: number;
  successCount: number;
  failureCount: number;
  prunedCount: number;
  error: string | null;
  createdAt: string;
}

export interface PushDevice {
  id: string;
  userId: string;
  platform: "android" | "ios";
  tokenPreview: string;
  lastSeenAt: string;
  createdAt: string;
}

export interface PushTestResult {
  outcome: PushOutcome;
  tokenCount: number;
  successCount?: number;
  failureCount?: number;
  prunedCount?: number;
}

/* ---------- Admin: bonus coins ---------- */

export type GrantRole = "user" | "service_provider";
export type SegmentKind = "joined_within" | "never_topped_up" | "no_spend_within";

/** `GET /api/admin/bonus/settings` — free coins each new account gets (0 = off). */
export interface BonusSettings {
  signupBonus: Record<GrantRole, number>;
  signupMessage: string;
  updatedAt: string | null;
}

export type GrantTarget =
  | { mode: "users"; userIds: string[] }
  | { mode: "all"; roles: GrantRole[] }
  | { mode: "segment"; roles: GrantRole[]; segment: { kind: SegmentKind; days?: number } };

/** One grant or removal, as `GET /api/admin/bonus/grants` lists it. */
export interface CoinGrant {
  id: string;
  kind: "grant" | "deduct";
  amount: number;
  message: string | null;
  target: {
    mode: "users" | "all" | "segment";
    roles: GrantRole[] | null;
    segment: { kind: SegmentKind; days: number | null } | null;
    users: { id: string; name: string | null }[] | null;
    userCount: number | null;
  };
  status: "running" | "done" | "interrupted";
  recipients: number;
  processed: number;
  failed: number;
  totalCredits: number;
  createdBy: { id: string; name: string | null } | null;
  createdAt: string;
  finishedAt: string | null;
}
