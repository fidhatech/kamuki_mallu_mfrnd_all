export type Role = "user" | "service_provider" | "admin";
export type CallType = "audio" | "video";

export interface SessionUser {
  id: string;
  phone: string | null;
  email: string | null;
  name: string;
  role: Role;
}

export interface OtpChannel {
  name: string;
  label: string;
}

export interface OtpChallenge {
  phone: string;
  challengeId: string;
  channel: string | null;
  expiresInSeconds: number;
  resendAvailableInSeconds: number;
}

// /api/auth/otp/verify answers with exactly one of these two shapes.
export type OtpVerifyResult =
  | { isNewUser: false; token: string; user: SessionUser }
  | { isNewUser: true; signupToken: string; phone: string };

export interface Provider {
  id: string;
  name: string;
  ratePerMinuteAudio: number;
  ratePerMinuteVideo: number;
  online: boolean;
}

export interface WalletTxn {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  reference: string | null;
  createdAt: string;
}

export interface WalletSnapshot {
  balance: number;
  transactions: WalletTxn[];
}

export interface IceServer {
  urls: string;
  username?: string;
  credential?: string;
}

export interface TurnCredentials {
  iceServers: IceServer[];
  ttl: number;
}

export type CallStatus =
  | "idle"
  | "ringing" // outgoing, waiting for provider
  | "incoming" // provider being rung
  | "ongoing"
  | "ended";

export type EndReason =
  | "ended_by_participant"
  | "insufficient_balance"
  | "server_restart";

export interface BillingTick {
  callId: string;
  minutesBilled: number;
  callerBalance: number;
}

export type LogKind = "out" | "in" | "info" | "credit" | "debit" | "error";

export interface LogEntry {
  id: number;
  ts: string;
  kind: LogKind;
  label: string;
  detail?: string;
}

/* ══════════════════════════ Phase 5 ══════════════════════════ */

export type Cursor = string | null;

/* ---------- Media ---------- */

export type MediaKind =
  | "profile_photo"
  | "cover_photo"
  | "content"
  | "chat_attachment"
  | "voice_sample";

export interface UploadTicket {
  mediaId: string;
  uploadUrl: string;
  s3Key: string;
  expiresIn: number;
  headers: Record<string, string>;
}

export interface MediaRow {
  mediaId: string;
  kind: MediaKind;
  status: "pending" | "uploaded" | "failed";
  moderationState: "not_required" | "pending" | "approved" | "rejected";
  expiresAt: string | null;
}

export interface MediaView {
  url: string;
  expiresIn: number;
  mediaId: string;
  kind: MediaKind;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  expiresAt: string | null;
}

/* ---------- Creator profile ---------- */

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

export interface CreatorStats {
  subscriberCount: number;
  contentCount: number;
  totalEarnedCredits?: number;
}

export interface OwnProfile {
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
  stats: Required<CreatorStats>;
  updatedAt: string | null;
}

/* ---------- Access verdicts ---------- */

export type AccessReason =
  | "creator_unavailable"
  | "blocked"
  | "subscription_required"
  | "insufficient_balance";

export interface AccessVerdict {
  allowed: boolean;
  reason: AccessReason | null;
  requires: "subscription" | "credits" | null;
  rate: number | null;
  subscription: SubscriptionSummary | null;
}

export type Feature = "audio" | "video" | "chat" | "content";

/* ---------- Discovery ---------- */

export interface CreatorCard {
  id: string;
  name: string | null;
  displayName: string | null;
  bio: string | null;
  gender: string | null;
  age: number | null;
  languages: string[];
  categories: string[];
  online: boolean;
  profilePhotoUrl: string | null;
  pricing: Pricing;
  access: AccessRules;
  availability: Availability;
  stats: CreatorStats;
}

// The profile endpoint replaces the card's plain access RULES with per-feature VERDICTS —
// the card tells you the creator's policy, the profile tells you what YOU can do.
export interface CreatorProfileFull extends Omit<CreatorCard, "access"> {
  coverPhotoUrl: string | null;
  subscription: SubscriptionSummary | null;
  access: Record<Feature, AccessVerdict>;
  content: ContentItem[];
}

/* ---------- Content ---------- */

export type Visibility = "public" | "subscribers" | "paid";
export type UnlockMode = "permanent" | "timed";

export interface ContentItem {
  id: string;
  creatorId: string;
  caption: string | null;
  visibility: Visibility;
  priceCredits: number | null;
  unlockMode: UnlockMode | null;
  unlockDurationHours: number | null;
  moderationState: "pending" | "approved" | "rejected";
  publishedAt: string | null;
  createdAt: string;
  mediaCount: number;
  entitled: boolean;
  reason: "subscription_required" | "unlock_required" | null;
  media: MediaView[];
  preview: MediaView | null;
  stats: { viewCount: number; unlockCount: number; earnedCredits: number };
}

/* ---------- Subscriptions ---------- */

export interface SubscriptionSummary {
  id: string;
  status: "active" | "expired" | "cancelled";
  startedAt?: string;
  expiresAt: string;
  autoRenew: boolean;
}

export interface Subscription {
  id: string;
  creatorId: string;
  creator: {
    id: string;
    name: string;
    displayName: string;
    profilePhotoId: string | null;
  } | null;
  status: "active" | "expired" | "cancelled";
  active: boolean;
  priceCredits: number;
  startedAt: string;
  expiresAt: string;
  autoRenew: boolean;
  cancelledAt: string | null;
}

export interface Subscriber {
  subscriptionId: string;
  user: { id: string; name: string | null };
  status: string;
  priceCredits: number;
  startedAt: string;
  expiresAt: string;
}

/* ---------- Chat ---------- */

export interface ChatThread {
  id: string;
  userId: string;
  creatorId: string;
  peer: {
    id: string;
    name: string;
    displayName: string;
    profilePhotoId: string | null;
  } | null;
  lastMessageAt: string;
  lastMessagePreview: string | null;
  unreadCount: number;
  createdAt: string;
}

export type ChatMessageType = "text" | "image" | "video" | "system";

export interface ChatMessage {
  id: string;
  threadId: string;
  senderId: string;
  type: ChatMessageType;
  body: string | null;
  mediaId: string | null;
  media: MediaView | null;
  mediaExpired: boolean;
  sessionId: string | null;
  clientMessageId: string | null;
  readAt: string | null;
  createdAt: string;
  // Client-only: an optimistic row that has not been acked yet.
  pending?: boolean;
  failed?: boolean;
}

export interface ChatSessionState {
  sessionId: string | null;
  threadId: string | null;
  ratePerMinute: number;
  free: boolean;
  minutesBilled: number;
  payerBalance: number | null;
  startedAt: string | null;
  active: boolean;
  endReason: string | null;
}

export interface ChatSessionRecord {
  id: string;
  threadId: string;
  userId: string;
  creatorId: string;
  status: "active" | "ended";
  ratePerMinute: number;
  minutesBilled: number;
  startedAt: string;
  endedAt: string | null;
  endReason: string | null;
}

/* ---------- Blocking ---------- */

export interface Block {
  id: string;
  blockedId: string;
  user: { id: string; name: string; displayName: string; role: Role } | null;
  reason: string | null;
  createdAt: string;
}

/* ---------- Top-up ---------- */

export interface TopupPackage {
  id: string;
  credits: number;
  amountMinor: number;
  currency: string;
}

export interface TopupOrder {
  id: string;
  packageId: string | null;
  credits: number;
  amountMinor: number;
  currency: string;
  provider: string;
  providerOrderId: string | null;
  status: "created" | "paid" | "failed" | "refunded";
  paidAt: string | null;
  createdAt: string;
}

/* ---------- Admin ---------- */

export interface AdminCreator {
  userId: string;
  /** The same condition accessService applies — whether anyone can reach them right now. */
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

export interface AdminContent {
  id: string;
  live: boolean;
  creatorId: string;
  caption: string | null;
  visibility: Visibility;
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
  creatorEarnings: {
    calls: number;
    chat: number;
    content: number;
    subscriptions: number;
  };
}

export interface Earnings {
  balance: number;
  totals: {
    calls: number;
    chat: number;
    content: number;
    subscriptions: number;
    total: number;
  };
  transactions: WalletTxn[];
  nextCursor: Cursor;
}
