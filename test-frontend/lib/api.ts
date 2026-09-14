import { getBaseUrl, getToken } from "./session";
import type {
  AccessMode,
  Block,
  ChatMessage,
  ChatSessionRecord,
  ChatThread,
  ContentItem,
  CreatorCard,
  CreatorProfileFull,
  Cursor,
  Earnings,
  MediaKind,
  MediaRow,
  MediaView,
  OtpChallenge,
  OtpChannel,
  OtpVerifyResult,
  OwnProfile,
  AdminContent,
  AdminCreator,
  PlatformStats,
  Provider,
  Role,
  SessionUser,
  Subscriber,
  Subscription,
  TopupOrder,
  TopupPackage,
  TurnCredentials,
  UnlockMode,
  UploadTicket,
  Visibility,
  WalletSnapshot,
} from "./types";

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  auth = false,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string>),
  };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(`${getBaseUrl()}${path}`, { ...init, headers });
    const text = await res.text();
    const body = text ? JSON.parse(text) : {};
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: body?.error?.message || body?.message || res.statusText,
      };
    }
    return { ok: true, status: res.status, data: body as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "network error",
    };
  }
}

// Every list endpoint is cursor-paginated; none accept an offset.
const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : "";
};

export const api = {
  /* ───────────── Auth (Phase 4) ───────────── */

  // Which delivery channels the server can actually use right now. Drives whether the
  // "send on WhatsApp" fallback button is rendered at all.
  otpChannels: () =>
    request<{ channels: OtpChannel[]; default: string }>("/api/auth/otp/channels"),

  requestOtp: (body: { phone: string; channel?: string }) =>
    request<OtpChallenge>("/api/auth/otp/request", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  resendOtp: (body: { challengeId: string; channel?: string }) =>
    request<{ challengeId: string; channel: string | null; delivered: boolean }>(
      "/api/auth/otp/resend",
      { method: "POST", body: JSON.stringify(body) },
    ),

  verifyOtp: (body: { challengeId: string; code: string }) =>
    request<OtpVerifyResult>("/api/auth/otp/verify", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  completeSignup: (body: {
    signupToken: string;
    name: string;
    role: Role;
    email?: string;
  }) =>
    request<{ token: string; user: SessionUser }>("/api/auth/signup/complete", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // Admin only — user and provider accounts have no password.
  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: SessionUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  me: () => request<{ user: SessionUser }>("/api/auth/me", {}, true),

  /* ───────────── Wallet & top-up ───────────── */

  wallet: () => request<WalletSnapshot>("/api/wallet", {}, true),

  topupPackages: () =>
    request<{ packages: TopupPackage[]; provider: string }>(
      "/api/wallet/topup/packages",
      {},
      true,
    ),

  createTopupOrder: (packageId: string) =>
    request<TopupOrder>(
      "/api/wallet/topup/order",
      { method: "POST", body: JSON.stringify({ packageId }) },
      true,
    ),

  // The provider calls this, not the app — but with the dev provider there is no
  // gateway to call it, so the console plays the provider itself. This is the one
  // endpoint here that is deliberately unauthenticated.
  topupWebhook: (body: {
    providerOrderId: string;
    status?: "paid" | "failed";
    failureReason?: string;
  }) =>
    request<{ credited: boolean; order: TopupOrder }>("/api/wallet/topup/webhook", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  topupOrders: (p: { cursor?: Cursor; limit?: number } = {}) =>
    request<{ orders: TopupOrder[]; nextCursor: Cursor }>(
      `/api/wallet/topup/orders${qs({ cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  /* ───────────── Media ───────────── */

  uploadUrl: (body: {
    kind: MediaKind;
    mimeType: string;
    sizeBytes: number;
    width?: number;
    height?: number;
    durationSec?: number;
  }) =>
    request<UploadTicket>(
      "/api/media/upload-url",
      { method: "POST", body: JSON.stringify(body) },
      true,
    ),

  confirmUpload: (mediaId: string) =>
    request<MediaRow>(`/api/media/${mediaId}/confirm`, { method: "POST" }, true),

  viewUrl: (mediaId: string) =>
    request<MediaView>(`/api/media/${mediaId}/view-url`, {}, true),

  /* ───────────── Creator console ───────────── */

  myProfile: () => request<OwnProfile>("/api/provider/me", {}, true),

  updateProfile: (body: Record<string, unknown>) =>
    request<OwnProfile>(
      "/api/provider/me",
      { method: "PATCH", body: JSON.stringify(body) },
      true,
    ),

  updatePricing: (body: Partial<Record<
    "audioPerMinute" | "videoPerMinute" | "chatPerMinute" | "subscriptionWeekly",
    number
  >>) =>
    request<OwnProfile>(
      "/api/provider/me/pricing",
      { method: "PATCH", body: JSON.stringify(body) },
      true,
    ),

  updateAccess: (body: Partial<Record<"audio" | "video" | "chat", AccessMode>>) =>
    request<OwnProfile>(
      "/api/provider/me/access",
      { method: "PATCH", body: JSON.stringify(body) },
      true,
    ),

  updateAvailability: (
    body: Partial<Record<"acceptingCalls" | "acceptingChats", boolean>>,
  ) =>
    request<OwnProfile>(
      "/api/provider/me/availability",
      { method: "PATCH", body: JSON.stringify(body) },
      true,
    ),

  submitVerification: (voiceSampleId: string) =>
    request<OwnProfile>(
      "/api/provider/me/verification",
      { method: "POST", body: JSON.stringify({ voiceSampleId }) },
      true,
    ),

  earnings: (p: { cursor?: Cursor; limit?: number } = {}) =>
    request<Earnings>(
      `/api/provider/me/earnings${qs({ cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  subscribers: (p: { cursor?: Cursor; limit?: number } = {}) =>
    request<{ subscribers: Subscriber[]; nextCursor: Cursor }>(
      `/api/provider/me/subscribers${qs({ cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  /* ───────────── Discovery ───────────── */

  creators: (
    p: {
      sort?: string;
      online?: boolean;
      language?: string;
      category?: string;
      maxAudioRate?: number;
      hasContent?: boolean;
      cursor?: Cursor;
      limit?: number;
    } = {},
  ) =>
    request<{ creators: CreatorCard[]; nextCursor: Cursor }>(
      `/api/creators${qs({
        sort: p.sort,
        online: p.online ? "true" : undefined,
        language: p.language,
        category: p.category,
        maxAudioRate: p.maxAudioRate,
        hasContent: p.hasContent ? "true" : undefined,
        cursor: p.cursor,
        limit: p.limit,
      })}`,
      {},
      true,
    ),

  creator: (id: string) =>
    request<CreatorProfileFull>(`/api/creators/${id}`, {}, true),

  creatorContent: (id: string, p: { cursor?: Cursor; limit?: number } = {}) =>
    request<{ content: ContentItem[]; nextCursor: Cursor }>(
      `/api/creators/${id}/content${qs({ cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  /* ───────────── Content ───────────── */

  createContent: (body: {
    mediaIds: string[];
    caption?: string;
    previewMediaId?: string;
    visibility?: Visibility;
    priceCredits?: number;
    unlockMode?: UnlockMode;
    unlockDurationHours?: number;
  }) =>
    request<ContentItem>(
      "/api/content",
      { method: "POST", body: JSON.stringify(body) },
      true,
    ),

  content: (id: string) => request<ContentItem>(`/api/content/${id}`, {}, true),

  updateContent: (id: string, body: Record<string, unknown>) =>
    request<ContentItem>(
      `/api/content/${id}`,
      { method: "PATCH", body: JSON.stringify(body) },
      true,
    ),

  deleteContent: (id: string) =>
    request<void>(`/api/content/${id}`, { method: "DELETE" }, true),

  unlockContent: (id: string) =>
    request<ContentItem>(`/api/content/${id}/unlock`, { method: "POST" }, true),

  feed: (p: { cursor?: Cursor; limit?: number } = {}) =>
    request<{ content: ContentItem[]; nextCursor: Cursor }>(
      `/api/content/feed${qs({ cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  /* ───────────── Subscriptions ───────────── */

  subscribe: (creatorId: string) =>
    request<Subscription>(
      "/api/subscriptions",
      { method: "POST", body: JSON.stringify({ creatorId }) },
      true,
    ),

  subscriptions: (p: { status?: "active"; cursor?: Cursor; limit?: number } = {}) =>
    request<{ subscriptions: Subscription[]; nextCursor: Cursor }>(
      `/api/subscriptions${qs({ status: p.status, cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  cancelSubscription: (id: string) =>
    request<Subscription>(`/api/subscriptions/${id}/cancel`, { method: "POST" }, true),

  renewSubscription: (id: string) =>
    request<Subscription>(`/api/subscriptions/${id}/renew`, { method: "POST" }, true),

  /* ───────────── Chat (REST half) ───────────── */

  openThread: (creatorId: string) =>
    request<ChatThread>(
      "/api/chat/threads",
      { method: "POST", body: JSON.stringify({ creatorId }) },
      true,
    ),

  threads: (p: { cursor?: Cursor; limit?: number } = {}) =>
    request<{ threads: ChatThread[]; nextCursor: Cursor }>(
      `/api/chat/threads${qs({ cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  messages: (threadId: string, p: { cursor?: Cursor; limit?: number } = {}) =>
    request<{ messages: ChatMessage[]; nextCursor: Cursor }>(
      `/api/chat/threads/${threadId}/messages${qs({ cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  markRead: (threadId: string, upToMessageId?: string) =>
    request<{ threadId: string; unreadCount: number; readAt: string }>(
      `/api/chat/threads/${threadId}/read`,
      { method: "POST", body: JSON.stringify({ upToMessageId }) },
      true,
    ),

  chatSession: (id: string) =>
    request<ChatSessionRecord>(`/api/chat/sessions/${id}`, {}, true),

  /* ───────────── Blocking ───────────── */

  blocks: (p: { cursor?: Cursor; limit?: number } = {}) =>
    request<{ blocks: Block[]; nextCursor: Cursor }>(
      `/api/blocks${qs({ cursor: p.cursor, limit: p.limit })}`,
      {},
      true,
    ),

  block: (blockedId: string, reason?: string) =>
    request<Block>(
      "/api/blocks",
      { method: "POST", body: JSON.stringify({ blockedId, reason }) },
      true,
    ),

  unblock: (id: string) =>
    request<void>(`/api/blocks/${id}`, { method: "DELETE" }, true),

  /* ───────────── Admin ───────────── */

  // Moderation is reactive: these list EVERYTHING so an admin can find something to take
  // down. Nothing is ever waiting for approval.
  adminCreators: (p: { cursor?: Cursor; limit?: number; state?: string } = {}) =>
    request<{ creators: AdminCreator[]; nextCursor: Cursor }>(
      `/api/admin/creators${qs({ cursor: p.cursor, limit: p.limit, state: p.state })}`,
      {},
      true,
    ),

  suspendCreator: (id: string, reason: string) =>
    request<AdminCreator>(
      `/api/admin/creators/${id}/suspend`,
      { method: "POST", body: JSON.stringify({ reason }) },
      true,
    ),

  restoreCreator: (id: string) =>
    request<AdminCreator>(`/api/admin/creators/${id}/restore`, { method: "POST" }, true),

  adminContent: (p: { cursor?: Cursor; limit?: number; state?: string } = {}) =>
    request<{ content: AdminContent[]; nextCursor: Cursor }>(
      `/api/admin/content${qs({ cursor: p.cursor, limit: p.limit, state: p.state })}`,
      {},
      true,
    ),

  takedownContent: (id: string, reason: string) =>
    request<AdminContent>(
      `/api/admin/content/${id}/takedown`,
      { method: "POST", body: JSON.stringify({ reason }) },
      true,
    ),

  restoreContent: (id: string) =>
    request<AdminContent>(`/api/admin/content/${id}/restore`, { method: "POST" }, true),

  stats: () => request<PlatformStats>("/api/admin/stats", {}, true),

  /* ───────────── Legacy / calling ───────────── */

  setRate: (rates: {
    ratePerMinuteAudio?: number;
    ratePerMinuteVideo?: number;
  }) =>
    request<{ ratePerMinuteAudio: number; ratePerMinuteVideo: number }>(
      "/api/provider/rate",
      { method: "PATCH", body: JSON.stringify(rates) },
      true,
    ),

  providers: () =>
    request<{ providers: Provider[] }>("/api/providers", {}, true),

  turnCredentials: () =>
    request<TurnCredentials>("/api/turn-credentials", {}, true),

  /* ───────────── Dev-only seeding ───────────── */

  seedUser: (body: {
    phone?: string;
    email?: string;
    password?: string;
    name: string;
    role: Role;
    ratePerMinuteAudio?: number;
    ratePerMinuteVideo?: number;
    initialBalance?: number;
  }) =>
    request<{
      user: SessionUser;
      wallet: { balance: number } | null;
    }>("/api/seed/user", { method: "POST", body: JSON.stringify(body) }),

  seedTopup: (body: { phone?: string; email?: string; amount: number }) =>
    request<{
      user: { id: string; phone: string | null; email: string | null };
      wallet: { balance: number };
      transaction: {
        id: string;
        type: string;
        amount: number;
        balanceAfter: number;
      };
    }>("/api/seed/topup", { method: "POST", body: JSON.stringify(body) }),
};

// Lightweight health probe for the top bar.
export async function ping(): Promise<boolean> {
  try {
    const res = await fetch(`${getBaseUrl()}/`, { method: "GET" });
    return res.ok;
  } catch {
    return false;
  }
}
