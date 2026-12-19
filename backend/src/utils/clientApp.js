/**
 * Which app a request comes from. Three apps share this backend, and the answer decides whose
 * account a phone / Google / Apple sign-in lands in:
 *
 *   - a creator (`service_provider`) has ONE account that signs in to every app — each app
 *     just draws it with its own UI. Creator accounts carry no `app`.
 *   - a member (`user`) has a SEPARATE account per app: the same phone signing in to a second
 *     app registers a new account there, with its own wallet. Member accounts carry `app`.
 *
 * Every app sends its id in the `X-App` header (the socket sends it as `auth.app`). A request
 * with no header is an app build from before this existed, and counts as LEGACY_CLIENT_APP —
 * the app every member account created before the split belongs to.
 */
import { AppError } from "./AppError.js";

export const CLIENT_APPS = ["kamuki", "mallufrnd", "mfrndhost"];

const DEFAULT_LEGACY_APP = "kamuki";

/**
 * TEMPORARY: while true, a member (`user`) account is shared by every app, like a creator's —
 * a man who signed up in one app signs in to all three with the same account (and wallet), and
 * signing up again in another app is refused as ALREADY_REGISTERED. Set back to `false` to
 * restore one member account per app.
 */
export const MEMBERS_SHARE_ACCOUNTS_ACROSS_APPS = true;

/** The app that headerless requests, and member accounts from before the split, belong to. */
export const legacyClientApp = () => {
  const configured = process.env.LEGACY_CLIENT_APP?.trim().toLowerCase();
  return CLIENT_APPS.includes(configured) ? configured : DEFAULT_LEGACY_APP;
};

/**
 * The app id for a raw header value: the legacy app when absent, `null` when it names no app
 * this backend knows (the caller decides whether that is a 400 or a 401).
 */
export const parseClientApp = (value) => {
  if (value === undefined || value === null || value === "") return legacyClientApp();
  const app = String(value).trim().toLowerCase();
  return CLIENT_APPS.includes(app) ? app : null;
};

/** The request's app, or a 400 for an `X-App` this backend doesn't know. */
export const requestClientApp = (req) => {
  const app = parseClientApp(req.headers["x-app"]);
  if (!app) throw new AppError(400, `unknown app — X-App must be one of: ${CLIENT_APPS.join(", ")}`);
  return app;
};

/**
 * Whether a session token may be used from `requestApp`. A member token works only in the app
 * its account belongs to (tokens from before the split carry no `app`: the legacy app's); a
 * creator's or an admin's works everywhere.
 */
export const tokenAllowedInApp = (payload, requestApp) =>
  MEMBERS_SHARE_ACCOUNTS_ACROSS_APPS ||
  payload.role !== "user" ||
  (payload.app ?? legacyClientApp()) === requestApp;

/** The app a member account belongs to. Accounts saved before the split have none yet. */
export const accountApp = (user) => (user.role === "user" ? (user.app ?? legacyClientApp()) : null);
