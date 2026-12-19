import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { platformDefaultsForNewProfile } from "./platformPricingService.js";
import { applySignupBonus } from "./bonusService.js";
import Wallet from "../models/Wallet.js";
import { AppError } from "../utils/AppError.js";
import appLogger from "../utils/appLogger.js";
import { audit } from "./auditService.js";
import { requireUsableMedia } from "./storageService.js";
import { requireObjectId } from "../utils/objectId.js";
import * as firebase from "./push/providers/firebase.js";
import { accountApp, legacyClientApp, MEMBERS_SHARE_ACCOUNTS_ACROSS_APPS } from "../utils/clientApp.js";

const SALT_ROUNDS = 10;
const TOKEN_EXPIRY = "30d";
const SIGNUP_TOKEN_EXPIRY = "15m";

export const hashPassword = (password) => bcrypt.hash(password, SALT_ROUNDS);
export const comparePassword = (password, hash) => bcrypt.compare(password, hash);

const getJwtSecret = () => {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not defined in environment variables.");
  }
  return process.env.JWT_SECRET;
};

// `app` is set for a member (`user`) session only: a member account belongs to one app, and
// requireAuth / socketAuth refuse its token in any other. A creator's token works in every app.
export const signToken = ({ id, role, app }) =>
  jwt.sign({ sub: id.toString(), role, ...(app && { app }) }, getJwtSecret(), { expiresIn: TOKEN_EXPIRY });

const sessionFor = async (user) => ({
  isNewUser: false,
  token: signToken({ id: user._id, role: user.role, app: accountApp(user) }),
  user: await sanitizeUser(user),
});

/**
 * The account an identity (`{ phone }`, `{ googleId }` or `{ appleId }`) signs in to from
 * `app`: its creator account if it has one — the same one in every app — otherwise its member
 * account in this app. A member account in another app is NOT a match: the same phone gets a
 * new account here. Member accounts from before the split may still lack `app`; they belong to
 * the legacy app.
 */
const findAccountForApp = async (identity, app) => {
  if (MEMBERS_SHARE_ACCOUNTS_ACROSS_APPS) {
    // TEMPORARY: any member account signs in to every app. A creator account still wins, then
    // the member account in this app (an identity may already have one per app), then the oldest.
    const accounts = await User.find({ ...identity, role: { $in: ["service_provider", "user"] } }).sort({
      createdAt: 1,
    });
    return (
      accounts.find((u) => u.role === "service_provider") ??
      accounts.find((u) => accountApp(u) === app) ??
      accounts[0] ??
      null
    );
  }
  return User.findOne({
    ...identity,
    $or: [
      { role: "service_provider" },
      { role: "user", app: app === legacyClientApp() ? { $in: [app, null] } : app },
    ],
  }).sort({ role: 1 }); // "service_provider" < "user": a creator account wins
};

/**
 * Verify a full session token. A signup token carries `purpose: "signup"` and is REJECTED
 * here — otherwise a caller who has only proven control of a phone number, with no account
 * yet, could reach authenticated endpoints.
 */
export const verifyToken = (token) => {
  const payload = jwt.verify(token, getJwtSecret());
  if (payload.purpose) {
    throw new Error("not a session token");
  }
  return payload;
};

// Short-lived, single-purpose token issued when a verified phone has no account yet.
export const signSignupToken = (phone) =>
  jwt.sign({ phone, purpose: "signup" }, getJwtSecret(), { expiresIn: SIGNUP_TOKEN_EXPIRY });

// Google and Apple sign-in, both through Firebase Auth. `firebase` is the token's
// `firebase.sign_in_provider`; `field` is where the provider's stable account id lives on User.
const SOCIAL_PROVIDERS = {
  google: { firebase: "google.com", field: "googleId", label: "Google" },
  apple: { firebase: "apple.com", field: "appleId", label: "Apple" },
};

// The same, for a verified Google / Apple account with no account yet. Carries the provider's
// email so signup can store it without trusting whatever the client sends.
export const signSocialSignupToken = ({ provider, id, email }) =>
  jwt.sign({ social: { provider, id, email }, purpose: "signup" }, getJwtSecret(), {
    expiresIn: SIGNUP_TOKEN_EXPIRY,
  });

/**
 * Returns `{ phone }` for a phone signup or `{ social: { provider, id, email } }` for a Google /
 * Apple one.
 */
export const verifySignupToken = (token) => {
  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret());
  } catch {
    throw new AppError(401, "invalid or expired signup token");
  }
  // Google signup tokens issued before Apple sign-in carried `google: { id, email }`.
  if (payload.google?.id && !payload.social) {
    payload.social = { provider: "google", ...payload.google };
  }
  const social = payload.social;
  const validSocial = social?.id && Object.hasOwn(SOCIAL_PROVIDERS, social.provider);
  if (payload.purpose !== "signup" || !(payload.phone || validSocial)) {
    throw new AppError(401, "invalid signup token");
  }
  return payload;
};

/**
 * `profileComplete` is what the mobile app gates the onboarding wizard on. A plain `user`
 * has no side collection, so it's derived straight off `User`; a `service_provider`'s
 * wizard also covers pricing + availability, which live on `ServiceProviderProfile` and
 * default to usable-but-unconfigured values (0 rates, everything open) that can't be told
 * apart from "the creator deliberately chose this" — so that role instead reads the
 * explicit `onboarded` flag set by `POST /api/provider/me/complete-onboarding`.
 */
export const sanitizeUser = async (user) => {
  let profileComplete = Boolean(user.dateOfBirth) && Boolean(user.profilePhotoId);
  if (user.role === "service_provider") {
    const profile = await ServiceProviderProfile.findOne({ userId: user._id }).select("onboarded");
    profileComplete = Boolean(profile?.onboarded);
  }

  return {
    id: user._id.toString(),
    phone: user.phone ?? null,
    email: user.email ?? null,
    // How this account signs in. The app needs it for Apple's token revocation on deletion.
    signInMethod: user.googleId ? "google" : user.appleId ? "apple" : user.role === "admin" ? "password" : "phone",
    name: user.name,
    role: user.role,
    // The app a member account belongs to; null for a creator (one account in every app).
    app: accountApp(user),
    profilePhotoId: user.profilePhotoId ? user.profilePhotoId.toString() : null,
    dateOfBirth: user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null,
    createdAt: user.createdAt,
    profileComplete,
  };
};

/**
 * Create an account plus the side collections its role requires. Single place that knows a
 * service_provider needs a profile and that everyone non-admin needs a wallet.
 */
export const provisionUser = async ({ phone, googleId, appleId, name, role, email, app }) => {
  const user = await User.create({
    phone,
    googleId,
    appleId,
    name,
    role,
    // Only a member account belongs to an app; a creator's is shared by every app.
    app: role === "user" ? (app ?? legacyClientApp()) : undefined,
    email: email ? email.toLowerCase() : undefined,
    phoneVerifiedAt: phone ? new Date() : undefined,
  });

  if (role === "service_provider") {
    // Prices and commission come from the platform — creators never set their own.
    await ServiceProviderProfile.create({ userId: user._id, ...(await platformDefaultsForNewProfile()) });
  }
  if (role === "user" || role === "service_provider") {
    await Wallet.create({ userId: user._id });
    // Free coins for a new account, when an admin has switched the welcome bonus on. Carried
    // on the returned document so the signup response can tell the app to celebrate it.
    user.welcomeBonus = await applySignupBonus(user);
  }

  return user;
};

/**
 * Decide what a freshly verified phone number earns: a session if the account exists, a
 * signup token if it doesn't. Bypass numbers skip the signup form entirely — a store
 * reviewer must never be asked to fill one in.
 */
export const resolveVerifiedPhone = async ({ phone, isBypass, bypass, ip, app = legacyClientApp() }) => {
  let user = await findAccountForApp({ phone }, app);

  if (!user && isBypass && bypass) {
    user = await provisionUser({ phone, name: bypass.name, role: bypass.role, app });
    appLogger.info(`Auto-created ${bypass.role} account for bypass number ${phone}`, "AUTH");
  }

  if (user) {
    if (isBypass) {
      await audit({ action: "bypass_login", phone, meta: { userId: user._id.toString() }, ip });
    }
    return sessionFor(user);
  }

  return { isNewUser: true, signupToken: signSignupToken(phone), phone };
};

/**
 * Google / Apple sign-in: the app signs in with the provider through Firebase Auth and sends the
 * Firebase ID token. Same answer shape as a verified OTP — a session for a known account, a
 * signup token for a new one, which then finishes through the same `completeSignup`.
 *
 * Accounts are matched on the provider's account id only, never on email: `email` on another
 * account is unverified profile data, so matching on it would hand that account to whoever owns
 * the address at Google or Apple.
 */
export const resolveSocialSignIn = async ({ provider, idToken, app = legacyClientApp() }) => {
  const config = SOCIAL_PROVIDERS[provider];
  if (typeof idToken !== "string" || !idToken) {
    throw new AppError(400, "idToken is required");
  }
  if (!firebase.isConfigured()) {
    throw new AppError(503, `${config.label} sign-in is not available right now`);
  }

  let decoded;
  try {
    decoded = await firebase.verifyIdToken(idToken);
  } catch {
    throw new AppError(401, `${config.label} sign-in failed. Please try again.`);
  }
  const id = decoded.firebase?.identities?.[config.firebase]?.[0];
  if (decoded.firebase?.sign_in_provider !== config.firebase || !id) {
    throw new AppError(401, `not a ${config.label} sign-in`);
  }

  const user = await findAccountForApp({ [config.field]: id }, app);
  if (user) return sessionFor(user);

  // Apple may hand out a private relay address; it is still verified and still reaches the user.
  const email = decoded.email_verified && decoded.email ? decoded.email.toLowerCase() : null;
  return {
    isNewUser: true,
    signupToken: signSocialSignupToken({ provider, id, email }),
    // Prefill for the signup form; the client may change the name. Apple never puts the name in
    // the token — the app reads it from Apple's own sign-in result instead.
    name: decoded.name ?? null,
    email,
  };
};

export const resolveGoogleSignIn = ({ idToken, app }) => resolveSocialSignIn({ provider: "google", idToken, app });
export const resolveAppleSignIn = ({ idToken, app }) => resolveSocialSignIn({ provider: "apple", idToken, app });

/** Finish registration for a phone proven by a verified OTP, or a verified Google / Apple account. */
export const completeSignup = async ({ signupToken, name, role, email, app = legacyClientApp() }) => {
  const { phone, social } = verifySignupToken(signupToken);
  const socialField = social && SOCIAL_PROVIDERS[social.provider].field;

  if (!["user", "service_provider"].includes(role)) {
    throw new AppError(400, "role must be 'user' or 'service_provider'");
  }
  if (typeof name !== "string" || !name.trim()) {
    throw new AppError(400, "name is required");
  }

  const duplicate = phone
    ? "an account already exists for this number"
    : `an account already exists for this ${SOCIAL_PROVIDERS[social.provider].label} account`;
  // One identity is EITHER one creator account (signs in to every app) OR member accounts, one
  // per app — never both, so a sign-in never has to choose between a creator and a member.
  const existing = await User.find(phone ? { phone } : { [socialField]: social.id }).select("role app").lean();
  if (existing.some((u) => u.role === "service_provider")) {
    throw new AppError(409, duplicate, "ALREADY_REGISTERED");
  }
  if (
    role === "user" &&
    existing.some((u) => u.role === "user" && (MEMBERS_SHARE_ACCOUNTS_ACROSS_APPS || accountApp(u) === app))
  ) {
    throw new AppError(409, duplicate, "ALREADY_REGISTERED");
  }
  if (role === "service_provider" && existing.length) {
    throw new AppError(
      409,
      phone
        ? "This number is already registered as a male account, so it can't sign up as female. Use a different number."
        : `This ${SOCIAL_PROVIDERS[social.provider].label} account is already registered as a male account, so it can't sign up as female.`,
      "MEMBER_CANNOT_HOST"
    );
  }

  // A Google / Apple account keeps its verified email — unless another account already lists
  // that address, in which case the new account simply goes without one (email is profile data
  // here, never a credential).
  if (social) {
    email = social.email && !(await User.exists({ email: social.email })) ? social.email : undefined;
  }

  try {
    const user = await provisionUser({
      phone,
      ...(social && { [socialField]: social.id }),
      name: name.trim(),
      role,
      email,
      app,
    });
    return {
      token: signToken({ id: user._id, role: user.role, app: accountApp(user) }),
      user: await sanitizeUser(user),
      // Coins credited as a welcome bonus (0 when off), so the app can show it right away —
      // a push can't reach an account that hasn't registered a device yet.
      welcomeBonus: user.welcomeBonus ?? 0,
    };
  } catch (err) {
    // Two concurrent completions race on the partial unique index; the loser gets a clean 409.
    if (err?.code === 11000) {
      throw new AppError(409, duplicate, "ALREADY_REGISTERED");
    }
    throw err;
  }
};

const MIN_AGE_YEARS = 18;

const parseDateOfBirth = (value) => {
  const dob = new Date(value);
  if (Number.isNaN(dob.getTime())) throw new AppError(400, "dateOfBirth is invalid");

  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - MIN_AGE_YEARS);
  if (dob > cutoff) throw new AppError(400, `must be at least ${MIN_AGE_YEARS} years old`);

  return dob;
};

const NAME_MAX = 50;

/** A display name: trimmed, inner whitespace collapsed, 1–50 characters. */
const parseName = (value) => {
  if (typeof value !== "string") throw new AppError(400, "name must be text");
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) throw new AppError(400, "name is required");
  if (name.length > NAME_MAX) throw new AppError(400, `name must be at most ${NAME_MAX} characters`);
  return name;
};

/**
 * Account-level profile fields any phone-role account can set on itself: the name, the avatar (see
 * `chatService`/`callHistoryService`'s peer photo resolution for why this exists separately
 * from `ServiceProviderProfile.profilePhotoId`) and, for a plain `user`, date of birth — a
 * `service_provider` keeps setting theirs via `PATCH /api/provider/me` instead, so this
 * never writes `dateOfBirth` for that role.
 */
export const updateOwnProfile = async (userId, { name, profilePhotoId, dateOfBirth } = {}) => {
  const update = {};

  if (name !== undefined) update.name = parseName(name);
  if (profilePhotoId !== undefined) {
    requireObjectId(profilePhotoId, "profilePhotoId");
    await requireUsableMedia(profilePhotoId, userId, "profile_photo");
    update.profilePhotoId = profilePhotoId;
  }
  if (dateOfBirth !== undefined) {
    update.dateOfBirth = parseDateOfBirth(dateOfBirth);
  }
  if (Object.keys(update).length === 0) {
    throw new AppError(400, "name, profilePhotoId or dateOfBirth is required");
  }

  const updated = await User.findByIdAndUpdate(userId, update, { returnDocument: "after" });
  return await sanitizeUser(updated);
};

/* ───────────── Admin login throttle ───────────── */

// The login answers with the exact reason it failed (see loginAdmin), which on its own would let
// anyone confirm an admin email and then guess its password forever. Two counters close that:
// wrong passwords per email, and every failure per IP (which caps probing for emails too).
// ponytail: in-process Maps, correct only while the API runs as one instance (the prod ASG is
// max 1 until Redis lands) — move these to Redis alongside presence when it scales out.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_PASSWORD_FAILURES = 5;
const MAX_IP_FAILURES = 20;
const failures = new Map(); // key -> { count, firstAt }

const failuresFor = (key, now) => {
  const entry = failures.get(key);
  if (!entry || now - entry.firstAt > LOGIN_WINDOW_MS) return null;
  return entry;
};

const recordFailure = (key, now) => {
  const entry = failuresFor(key, now) ?? { count: 0, firstAt: now };
  entry.count += 1;
  failures.set(key, entry);
  return entry;
};

const retryAfterMinutes = (entry, now) => Math.max(1, Math.ceil((entry.firstAt + LOGIN_WINDOW_MS - now) / 60000));

/** Test hook: the throttle is process state, so each test starts from a clean slate. */
export const resetLoginThrottle = () => failures.clear();

/**
 * Email + password login, restricted to admins. Regular accounts have no password at all —
 * this exists so the admin panel stays reachable when SMS delivery is not.
 *
 * Every failure carries a `code` and a message that says exactly what is wrong, because an
 * operator locked out of the console needs to know whether to fix the email, the password or
 * the account. The throttle above is what makes that specificity safe to hand out.
 */
export const loginAdmin = async ({ email, password, ip }) => {
  if (!email || !password) {
    throw new AppError(
      400,
      !email && !password ? "Enter your email and password." : !email ? "Enter your email." : "Enter your password.",
      "MISSING_FIELDS",
    );
  }

  const now = Date.now();
  const normalizedEmail = String(email).trim().toLowerCase();
  const emailKey = `email:${normalizedEmail}`;
  const ipKey = `ip:${ip ?? "unknown"}`;

  for (const [key, max] of [
    [emailKey, MAX_PASSWORD_FAILURES],
    [ipKey, MAX_IP_FAILURES],
  ]) {
    const entry = failuresFor(key, now);
    if (entry && entry.count >= max) {
      const minutes = retryAfterMinutes(entry, now);
      throw new AppError(
        429,
        `Too many failed sign-ins ${key === emailKey ? "for this email" : "from this network"}. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        "TOO_MANY_ATTEMPTS",
        { retryAfterMinutes: minutes },
      );
    }
  }

  const fail = (status, message, code, details) => {
    recordFailure(ipKey, now);
    return new AppError(status, message, code, details);
  };

  const user = await User.findOne({ email: normalizedEmail }).select("+passwordHash");
  if (!user) {
    throw fail(401, `No account uses ${normalizedEmail}. Check the spelling, or use the email the admin account was created with.`, "NO_ACCOUNT");
  }
  if (user.role !== "admin") {
    const kind = user.role === "service_provider" ? "a creator" : "a user";
    throw fail(403, `${normalizedEmail} belongs to ${kind} account, not an admin. Creators and users sign in on the app with their phone number.`, "NOT_ADMIN");
  }
  if (!user.passwordHash) {
    throw fail(403, "This admin account has no password set, so it can't sign in here. Ask another admin to set one.", "NO_PASSWORD");
  }
  if (!(await comparePassword(password, user.passwordHash))) {
    const entry = recordFailure(emailKey, now);
    recordFailure(ipKey, now);
    const left = MAX_PASSWORD_FAILURES - entry.count;
    throw new AppError(
      401,
      left > 0
        ? `Wrong password for ${normalizedEmail}. ${left} attempt${left === 1 ? "" : "s"} left before sign-in is paused for 15 minutes.`
        : "Wrong password. Sign-in for this email is paused for 15 minutes.",
      "WRONG_PASSWORD",
      { attemptsLeft: Math.max(0, left) },
    );
  }

  failures.delete(emailKey);
  await audit({ action: "admin_login", actorId: user._id, meta: { email: user.email }, ip });
  return { token: signToken({ id: user._id, role: user.role }), user: await sanitizeUser(user) };
};

/**
 * Create the first admin from env vars if none exists. Seeding is dev-only, so without this
 * there is no way to get an admin into a production database — and no way to reach /admin.
 * Idempotent: does nothing once any admin exists.
 */
export const bootstrapAdmin = async () => {
  const email = process.env.ADMIN_BOOTSTRAP_EMAIL;
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!email || !password) return { created: false, reason: "not configured" };

  if (await User.exists({ role: "admin" })) {
    return { created: false, reason: "admin already exists" };
  }

  const user = await User.create({
    email: email.toLowerCase(),
    passwordHash: await hashPassword(password),
    name: "Administrator",
    role: "admin",
  });

  await audit({ action: "admin_bootstrapped", actorId: user._id, meta: { email: user.email } });
  appLogger.info(`Bootstrapped admin account ${user.email}`, "AUTH");
  return { created: true, email: user.email };
};
