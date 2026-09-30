import type {
  AdminContent,
  AdminCreator,
  AdminUser,
  AnalyticsRange,
  AnalyticsResponse,
  AuditLogRow,
  BulkResult,
  BypassNumber,
  CreatorDetail,
  CreatorProfile,
  CreatorSort,
  CreatorSummary,
  Cursor,
  DashboardInsights,
  LiveStatus,
  MediaView,
  PaymentGatewayMode,
  PaymentSettings,
  PayoutPolicy,
  PayoutProvider,
  PayoutSettings,
  PlatformStats,
  Commission,
  PlatformPricing,
  BillingBlocks,
  CoinSettings,
  BonusSettings,
  CoinGrant,
  GrantTarget,
  Pricing,
  PushDevice,
  PushLogEntry,
  PushStatus,
  PushTestResult,
  PushType,
  SessionUser,
  SubscriberSort,
  SubscribersResponse,
  TopupOrder,
  TopupOrderStatus,
  UserSort,
  WithdrawalRequest,
  WithdrawalStatus,
} from "./types";

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  /** Machine-readable reason from the backend, when it sends one (e.g. "WRONG_PASSWORD"). */
  code?: string;
  details?: Record<string, unknown>;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string>),
  };

  try {
    // Same-origin through the /api proxy, so the HttpOnly session cookie goes with every call.
    const res = await fetch(path, { ...init, headers, credentials: "same-origin" });
    const text = await res.text();
    const body = text ? JSON.parse(text) : {};
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: body?.error?.message || body?.message || res.statusText,
        code: body?.error?.code,
        details: body?.error?.details,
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

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : "";
};

export const api = {
  /* ───────────── Auth ───────────── */

  // Sets the HttpOnly session cookie. The response still carries a token (the app and the
  // static /admin page use it); the console deliberately ignores it.
  login: (body: { email: string; password: string }) =>
    request<{ user: SessionUser }>("/api/auth/login", { method: "POST", body: JSON.stringify(body) }),

  /** Clears the session cookie — page script can't, since it's HttpOnly. */
  logout: () => request<void>("/api/auth/logout", { method: "POST" }),

  me: () => request<{ user: SessionUser }>("/api/auth/me"),

  /* ───────────── Media ───────────── */

  viewUrl: (mediaId: string) => request<MediaView>(`/api/media/${mediaId}/view-url`),

  /* ───────────── Admin: creators ───────────── */

  adminCreators: (
    p: {
      cursor?: Cursor;
      limit?: number;
      state?: string;
      q?: string;
      category?: string;
      language?: string;
      priceField?: keyof Pricing;
      minPrice?: number;
      maxPrice?: number;
      sort?: CreatorSort;
    } = {},
  ) =>
    request<{ creators: AdminCreator[]; nextCursor: Cursor }>(
      `/api/admin/creators${qs({
        cursor: p.cursor,
        limit: p.limit,
        state: p.state,
        q: p.q,
        category: p.category,
        language: p.language,
        priceField: p.priceField,
        minPrice: p.minPrice,
        maxPrice: p.maxPrice,
        sort: p.sort,
      })}`,
    ),

  adminCreatorDetail: (id: string) => request<CreatorDetail>(`/api/admin/creators/${id}`),

  adminCreatorLiveStatus: (id: string) =>
    request<LiveStatus>(`/api/admin/creators/${id}/live-status`),

  adminCreatorSubscribers: (
    id: string,
    p: { cursor?: Cursor; limit?: number; sort?: SubscriberSort } = {},
  ) =>
    request<SubscribersResponse>(
      `/api/admin/creators/${id}/subscribers${qs({
        cursor: p.cursor,
        limit: p.limit,
        sort: p.sort,
      })}`,
    ),

  /* ───────────── Admin: users ───────────── */

  adminUsers: (
    p: {
      cursor?: Cursor;
      limit?: number;
      q?: string;
      minSpend?: number;
      maxSpend?: number;
      sort?: UserSort;
    } = {},
  ) =>
    request<{ users: AdminUser[]; nextCursor: Cursor }>(
      `/api/admin/users${qs({
        cursor: p.cursor,
        limit: p.limit,
        q: p.q,
        minSpend: p.minSpend,
        maxSpend: p.maxSpend,
        sort: p.sort,
      })}`,
    ),

  suspendCreator: (id: string, reason: string) =>
    request<CreatorSummary>(`/api/admin/creators/${id}/suspend`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  restoreCreator: (id: string) =>
    request<CreatorSummary>(`/api/admin/creators/${id}/restore`, { method: "POST" }),

  bulkSuspendCreators: (ids: string[], reason: string) =>
    request<BulkResult>(`/api/admin/creators/bulk-suspend`, {
      method: "POST",
      body: JSON.stringify({ ids, reason }),
    }),

  bulkRestoreCreators: (ids: string[]) =>
    request<BulkResult>(`/api/admin/creators/bulk-restore`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),

  getPlatformPricing: () => request<PlatformPricing>(`/api/admin/pricing`),

  getCoinSettings: () => request<CoinSettings>(`/api/admin/coins`),

  getBonusSettings: () => request<BonusSettings>(`/api/admin/bonus/settings`),

  updateBonusSettings: (body: { signupBonus?: Partial<BonusSettings["signupBonus"]>; signupMessage?: string }) =>
    request<BonusSettings>(`/api/admin/bonus/settings`, { method: "PATCH", body: JSON.stringify(body) }),

  previewGrant: (target: GrantTarget, amount?: number) =>
    request<{ recipients: number; totalCredits: number | null }>(`/api/admin/bonus/preview`, {
      method: "POST",
      body: JSON.stringify({ target, amount }),
    }),

  /** A picked list is paid before this returns (201); a role or segment keeps running (202). */
  createGrant: (body: { target: GrantTarget; amount: number; message?: string }) =>
    request<CoinGrant>(`/api/admin/bonus/grants`, { method: "POST", body: JSON.stringify(body) }),

  deductCoins: (body: { userId: string; amount: number; reason: string }) =>
    request<CoinGrant>(`/api/admin/bonus/deduct`, { method: "POST", body: JSON.stringify(body) }),

  listGrants: (cursor?: Cursor) =>
    request<{ grants: CoinGrant[]; nextCursor: Cursor }>(
      `/api/admin/bonus/grants${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
    ),

  resumeGrant: (id: string) => request<CoinGrant>(`/api/admin/bonus/grants/${id}/resume`, { method: "POST" }),

  /** What users pay ("amountMinor paise buys credits coins") and/or the packs (amountMinor fixes a pack's price). Withdrawal value is the payout policy's. */
  updateCoinSettings: (body: {
    purchaseRate?: { amountMinor: number; credits: number };
    packages?: { id?: string; credits: number; amountMinor?: number }[];
  }) =>
    request<CoinSettings>(`/api/admin/coins`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  updatePlatformPricing: (body: {
    pricing?: Partial<Pricing>;
    commission?: Partial<Commission>;
    billingBlockSeconds?: Partial<BillingBlocks>;
    subscriptionPeriodDays?: number;
  }) =>
    request<PlatformPricing>(`/api/admin/pricing`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  /** Each field: a number overrides the platform for this creator, null follows it again. */
  overrideCreatorPricing: (
    id: string,
    body: Partial<Pricing> & {
      commission?: Partial<Record<keyof Commission, number | null>>;
      billingBlockSeconds?: Partial<Record<keyof BillingBlocks, number | null>>;
      subscriptionPeriodDays?: number | null;
    },
  ) =>
    request<CreatorDetail>(`/api/admin/creators/${id}/pricing`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  overrideCreatorAccess: (id: string, body: Partial<Record<"audio" | "video" | "chat", "open" | "subscribers_only">>) =>
    request<CreatorProfile>(`/api/admin/creators/${id}/access`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  overrideCreatorAvailability: (id: string, body: Partial<Record<"acceptingCalls" | "acceptingChats", boolean>>) =>
    request<CreatorProfile>(`/api/admin/creators/${id}/availability`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  overrideCreatorProfile: (id: string, body: Record<string, unknown>) =>
    request<CreatorProfile>(`/api/admin/creators/${id}/profile`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  /* ───────────── Admin: content ───────────── */

  adminContent: (
    p: {
      cursor?: Cursor;
      limit?: number;
      state?: string;
      q?: string;
      visibility?: string;
      creatorId?: string;
    } = {},
  ) =>
    request<{ content: AdminContent[]; nextCursor: Cursor }>(
      `/api/admin/content${qs({
        cursor: p.cursor,
        limit: p.limit,
        state: p.state,
        q: p.q,
        visibility: p.visibility,
        creatorId: p.creatorId,
      })}`,
    ),

  /** Presigns a content upload owned by the CREATOR, not the admin — required
   * so `createContentForCreator` below (which checks media ownership) accepts it. */
  adminCreatorMediaUploadUrl: (
    creatorId: string,
    body: {
      kind: "content";
      mimeType: string;
      sizeBytes: number;
      width?: number;
      height?: number;
      durationSec?: number;
    },
  ) =>
    request<{
      mediaId: string;
      uploadUrl: string;
      s3Key: string;
      expiresIn: number;
      headers: Record<string, string>;
    }>(`/api/admin/creators/${creatorId}/media/upload-url`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  adminCreatorMediaConfirm: (creatorId: string, mediaId: string) =>
    request<{ mediaId: string; kind: string; status: string; moderationState: string }>(
      `/api/admin/creators/${creatorId}/media/${mediaId}/confirm`,
      { method: "POST" },
    ),

  /** Publishes a post as the creator — same shape `POST /api/content` takes. */
  createContentForCreator: (
    creatorId: string,
    body: {
      caption?: string;
      mediaIds: string[];
      previewMediaId?: string;
      visibility?: "public" | "subscribers" | "paid";
      priceCredits?: number;
    },
  ) =>
    request<AdminContent>(`/api/admin/creators/${creatorId}/content`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  takedownContent: (id: string, reason: string) =>
    request<AdminContent>(`/api/admin/content/${id}/takedown`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  restoreContent: (id: string) =>
    request<AdminContent>(`/api/admin/content/${id}/restore`, { method: "POST" }),

  bulkTakedownContent: (ids: string[], reason: string) =>
    request<BulkResult>(`/api/admin/content/bulk-takedown`, {
      method: "POST",
      body: JSON.stringify({ ids, reason }),
    }),

  bulkRestoreContent: (ids: string[]) =>
    request<BulkResult>(`/api/admin/content/bulk-restore`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),

  /* ───────────── Admin: stats ───────────── */

  stats: () => request<PlatformStats>("/api/admin/stats"),

  analytics: (range?: AnalyticsRange) =>
    request<AnalyticsResponse>(`/api/admin/analytics${qs({ range })}`),

  insights: () => request<DashboardInsights>("/api/admin/insights"),

  /* ───────────── Admin: bypass numbers ───────────── */

  bypassNumbers: () =>
    request<{ bypassEnabled: boolean; bypassNumbers: BypassNumber[] }>(
      "/api/admin/bypass-numbers",
    ),

  createBypassNumber: (body: {
    phone: string;
    code: string;
    role: BypassNumber["role"];
    name: string;
    note?: string;
    isActive?: boolean;
    expiresAt?: string | null;
  }) =>
    request<{ bypassNumber: BypassNumber }>("/api/admin/bypass-numbers", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateBypassNumber: (id: string, body: Record<string, unknown>) =>
    request<{ bypassNumber: BypassNumber }>(`/api/admin/bypass-numbers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  deleteBypassNumber: (id: string) =>
    request<{ deleted: true; id: string }>(`/api/admin/bypass-numbers/${id}`, {
      method: "DELETE",
    }),

  /* ───────────── Admin: audit log ───────────── */

  // Backend responds { logs: [...] }, not { auditLogs: [...] } — verified against
  // admin.controller.js's listAuditLogs handler directly.
  auditLogs: (p: { action?: string; limit?: number } = {}) =>
    request<{ logs: AuditLogRow[] }>(
      `/api/admin/audit-logs${qs({ action: p.action, limit: p.limit })}`,
    ),

  /* ───────────── Admin: payments (wallet top-ups) ───────────── */

  paymentSettings: () => request<PaymentSettings>("/api/admin/payment-settings"),

  setPaymentMode: (mode: PaymentGatewayMode) =>
    request<{ provider: string; mode: PaymentGatewayMode; updatedAt: string }>(
      "/api/admin/payment-settings",
      { method: "PATCH", body: JSON.stringify({ mode }) },
    ),

  topupOrders: (p: { cursor?: Cursor; limit?: number; status?: TopupOrderStatus } = {}) =>
    request<{ orders: TopupOrder[]; nextCursor: Cursor }>(
      `/api/admin/topup/orders${qs({ cursor: p.cursor, limit: p.limit, status: p.status })}`,
    ),

  refundTopupOrder: (id: string) =>
    request<TopupOrder>(`/api/admin/topup/orders/${id}/refund`, { method: "POST" }),

  /* ───────────── Admin: payouts (creator withdrawals) ───────────── */

  payoutSettings: () => request<PayoutSettings>("/api/admin/payout-settings"),

  setPayoutProvider: (provider: PayoutProvider) =>
    request<{ provider: PayoutProvider }>("/api/admin/payout-settings", {
      method: "PATCH",
      body: JSON.stringify({ provider }),
    }),

  payoutPolicy: () => request<PayoutPolicy>("/api/admin/payout-policy"),

  setPayoutPolicy: (policy: Partial<Omit<PayoutPolicy, "creditToMinor">>) =>
    request<PayoutPolicy>("/api/admin/payout-policy", { method: "PATCH", body: JSON.stringify(policy) }),

  withdrawals: (p: { cursor?: Cursor; limit?: number; status?: WithdrawalStatus } = {}) =>
    request<{ withdrawals: WithdrawalRequest[]; nextCursor: Cursor }>(
      `/api/admin/withdrawals${qs({ cursor: p.cursor, limit: p.limit, status: p.status })}`,
    ),

  sendWithdrawal: (id: string) => request<WithdrawalRequest>(`/api/admin/withdrawals/${id}/send`, { method: "POST" }),

  markPaidWithdrawal: (id: string) =>
    request<WithdrawalRequest>(`/api/admin/withdrawals/${id}/mark-paid`, { method: "POST" }),

  rejectWithdrawal: (id: string, reason: string) =>
    request<WithdrawalRequest>(`/api/admin/withdrawals/${id}/reject`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  reconcileWithdrawal: (id: string) =>
    request<WithdrawalRequest>(`/api/admin/withdrawals/${id}/reconcile`, { method: "POST" }),

  /* ───────────── Admin: push notifications ───────────── */

  pushStatus: () => request<PushStatus>("/api/admin/push/status"),

  pushLog: (p: { cursor?: Cursor; limit?: number; type?: PushType; userId?: string } = {}) =>
    request<{ entries: PushLogEntry[]; nextCursor: Cursor }>(
      `/api/admin/push/log${qs({ cursor: p.cursor, limit: p.limit, type: p.type, userId: p.userId })}`,
    ),

  sendTestPush: (body: { userId: string; title?: string; body?: string }) =>
    request<PushTestResult>("/api/admin/push/test", { method: "POST", body: JSON.stringify(body) }),

  userDevices: (userId: string) =>
    request<{ devices: PushDevice[] }>(`/api/admin/users/${userId}/devices`),

  removeDevice: (deviceId: string) =>
    request<void>(`/api/admin/devices/${deviceId}`, { method: "DELETE" }),
};
