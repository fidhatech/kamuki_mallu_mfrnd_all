// The session itself is an HttpOnly cookie the backend sets on sign-in: page script never sees
// the token, so there is nothing here to store or clear. What's left is the one piece of config
// the UI shows — which backend the /api proxy points at (see next.config.ts) — for error messages.
export const API_TARGET = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3000")
  .trim()
  .replace(/\/+$/, "");
