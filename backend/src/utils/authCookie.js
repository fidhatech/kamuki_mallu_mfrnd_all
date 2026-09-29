/**
 * The admin console's session cookie. HttpOnly so no script on the page can read the token (an
 * XSS can't walk off with the session the way it could from sessionStorage), SameSite=Strict
 * so no other site can ride it, and scoped to /api because that's all it is for.
 *
 * The console reaches the API through its own /api proxy (admin-console/next.config.ts), which
 * is what makes this a first-party cookie there. Bearer tokens keep working for the mobile app
 * and the static /admin page; the cookie is an additional way in, not a replacement.
 */
export const SESSION_COOKIE = "fidha_admin_session";

const TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // matches TOKEN_EXPIRY in authService

const baseOptions = () => ({
  httpOnly: true,
  sameSite: "strict",
  // Browsers accept Secure cookies on http://localhost, so this holds in local dev too; it's
  // only relaxed for tests and a plain-http dev API.
  secure: process.env.NODE_ENV === "production",
  path: "/api",
});

export const setSessionCookie = (res, token) =>
  res.cookie(SESSION_COOKIE, token, { ...baseOptions(), maxAge: TOKEN_MAX_AGE_MS });

export const clearSessionCookie = (res) => res.clearCookie(SESSION_COOKIE, baseOptions());

/** Reads one cookie off the raw header — the only cookie this API reads, so no parser dependency. */
export const readSessionCookie = (req) => {
  const header = req.headers?.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > -1 && part.slice(0, eq).trim() === SESSION_COOKIE) {
      return decodeURIComponent(part.slice(eq + 1).trim()) || null;
    }
  }
  return null;
};
