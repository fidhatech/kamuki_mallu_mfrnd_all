import { getBaseUrl, getToken } from "./session";
import type {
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
  register: (body: {
    email: string;
    password: string;
    name: string;
    role: Role;
  }) => request<{ user: SessionUser }>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(body),
  }),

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
    email: string;
    password: string;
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

  seedTopup: (body: { email: string; amount: number }) =>
    request<{
      user: { id: string; email: string };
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
