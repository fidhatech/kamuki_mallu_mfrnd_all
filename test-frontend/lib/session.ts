import type { SessionUser } from "./types";

// Base URL is shared config across tabs (localStorage).
// Token + identity are per-tab (sessionStorage) so two browser tabs can
// hold two different logins — exactly what you need to place a call
// between a user in one tab and a provider in another.

const BASE_KEY = "fidha.baseUrl";
const TOKEN_KEY = "fidha.token";
const USER_KEY = "fidha.user";

export const DEFAULT_BASE = "http://localhost:3000";

export function getBaseUrl(): string {
  if (typeof window === "undefined") return DEFAULT_BASE;
  return localStorage.getItem(BASE_KEY) || DEFAULT_BASE;
}

export function setBaseUrl(url: string) {
  localStorage.setItem(BASE_KEY, url.replace(/\/+$/, ""));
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
