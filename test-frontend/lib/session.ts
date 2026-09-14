import type { SessionUser } from "./types";

// Base URL is shared config across tabs (localStorage).
// Token + identity are per-tab (sessionStorage) so two browser tabs can
// hold two different logins — exactly what you need to place a call
// between a user in one tab and a provider in another.

const BASE_KEY = "fidha.baseUrl";
const TOKEN_KEY = "fidha.token";
const USER_KEY = "fidha.user";

const stripTrailingSlashes = (url: string) => url.replace(/\/+$/, "");

// Deployment default: NEXT_PUBLIC_API_BASE_URL (inlined at build time),
// falling back to localhost. A runtime override saved from the TopBar
// (localStorage) still wins over both.
const ENV_BASE = process.env.NEXT_PUBLIC_API_BASE_URL;
export const DEFAULT_BASE = ENV_BASE
  ? stripTrailingSlashes(ENV_BASE)
  : "http://localhost:3000";

export function getBaseUrl(): string {
  if (typeof window === "undefined") return DEFAULT_BASE;
  return localStorage.getItem(BASE_KEY) || DEFAULT_BASE;
}

export function setBaseUrl(url: string) {
  localStorage.setItem(BASE_KEY, stripTrailingSlashes(url));
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(TOKEN_KEY);
}

export function getUser(): SessionUser | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(USER_KEY);
  return raw ? (JSON.parse(raw) as SessionUser) : null;
}

export function saveSession(token: string, user: SessionUser) {
  sessionStorage.setItem(TOKEN_KEY, token);
  sessionStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
}
