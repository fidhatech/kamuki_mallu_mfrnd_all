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

export interface Pricing {
  audioPerMinute: number;
  videoPerMinute: number;
  chatPerMinute: number;
  subscriptionWeekly: number;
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
  phone: string | null;
  live: boolean;
  earnings: { balance: number; totals: EarningsTotals };
  liveStatus: LiveStatus;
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
