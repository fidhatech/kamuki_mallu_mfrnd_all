import { getBaseUrl, getToken } from "./session";
import type {
  OtpChallenge,
  OtpChannel,
  OtpVerifyResult,
  Provider,
  Role,
  SessionUser,
  TurnCredentials,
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

export const api = {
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

  wallet: () => request<WalletSnapshot>("/api/wallet", {}, true),

  turnCredentials: () =>
    request<TurnCredentials>("/api/turn-credentials", {}, true),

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
