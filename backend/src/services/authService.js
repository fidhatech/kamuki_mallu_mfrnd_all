import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Wallet from "../models/Wallet.js";
import { AppError } from "../utils/AppError.js";
import appLogger from "../utils/appLogger.js";
import { audit } from "./auditService.js";
import { requireUsableMedia } from "./storageService.js";
import { requireObjectId } from "../utils/objectId.js";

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

export const signToken = ({ id, role }) =>
  jwt.sign({ sub: id.toString(), role }, getJwtSecret(), { expiresIn: TOKEN_EXPIRY });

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

export const verifySignupToken = (token) => {
  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret());
  } catch {
    throw new AppError(401, "invalid or expired signup token");
  }
  if (payload.purpose !== "signup" || !payload.phone) {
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
    name: user.name,
    role: user.role,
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
export const provisionUser = async ({ phone, name, role, email }) => {
  const user = await User.create({
    phone,
    name,
    role,
    email: email ? email.toLowerCase() : undefined,
    phoneVerifiedAt: new Date(),
  });

  if (role === "service_provider") {
    await ServiceProviderProfile.create({ userId: user._id });
  }
  if (role === "user" || role === "service_provider") {
    await Wallet.create({ userId: user._id });
  }

  return user;
};

/**
 * Decide what a freshly verified phone number earns: a session if the account exists, a
 * signup token if it doesn't. Bypass numbers skip the signup form entirely — a store
 * reviewer must never be asked to fill one in.
 */
export const resolveVerifiedPhone = async ({ phone, isBypass, bypass, ip }) => {
  let user = await User.findOne({ phone });

  if (!user && isBypass && bypass) {
    user = await provisionUser({ phone, name: bypass.name, role: bypass.role });
    appLogger.info(`Auto-created ${bypass.role} account for bypass number ${phone}`, "AUTH");
  }

  if (user) {
    if (isBypass) {
      await audit({ action: "bypass_login", phone, meta: { userId: user._id.toString() }, ip });
    }
    return {
      isNewUser: false,
      token: signToken({ id: user._id, role: user.role }),
      user: await sanitizeUser(user),
    };
  }

  return { isNewUser: true, signupToken: signSignupToken(phone), phone };
};

/** Finish registration for a phone already proven by a verified OTP. */
export const completeSignup = async ({ signupToken, name, role, email }) => {
  const { phone } = verifySignupToken(signupToken);

  if (!["user", "service_provider"].includes(role)) {
    throw new AppError(400, "role must be 'user' or 'service_provider'");
  }
  if (typeof name !== "string" || !name.trim()) {
    throw new AppError(400, "name is required");
  }

  const existing = await User.findOne({ phone });
  if (existing) {
    throw new AppError(409, "an account already exists for this number");
  }

  try {
    const user = await provisionUser({ phone, name: name.trim(), role, email });
    return { token: signToken({ id: user._id, role: user.role }), user: await sanitizeUser(user) };
  } catch (err) {
    // Two concurrent completions race on the partial unique index; the loser gets a clean 409.
    if (err?.code === 11000) {
      throw new AppError(409, "an account already exists for this number");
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

/**
 * Account-level profile fields any phone-role account can set on itself: the avatar (see
 * `chatService`/`callHistoryService`'s peer photo resolution for why this exists separately
 * from `ServiceProviderProfile.profilePhotoId`) and, for a plain `user`, date of birth — a
 * `service_provider` keeps setting theirs via `PATCH /api/provider/me` instead, so this
 * never writes `dateOfBirth` for that role.
 */
export const updateOwnProfile = async (userId, { profilePhotoId, dateOfBirth } = {}) => {
  const update = {};

  if (profilePhotoId !== undefined) {
    requireObjectId(profilePhotoId, "profilePhotoId");
    await requireUsableMedia(profilePhotoId, userId, "profile_photo");
    update.profilePhotoId = profilePhotoId;
  }
  if (dateOfBirth !== undefined) {
    update.dateOfBirth = parseDateOfBirth(dateOfBirth);
  }
  if (Object.keys(update).length === 0) {
    throw new AppError(400, "profilePhotoId or dateOfBirth is required");
  }

  const updated = await User.findByIdAndUpdate(userId, update, { returnDocument: "after" });
  return await sanitizeUser(updated);
};

/**
 * Email + password login, restricted to admins. Regular accounts have no password at all —
 * this exists so the admin panel stays reachable when SMS delivery is not.
 */
export const loginAdmin = async ({ email, password, ip }) => {
  if (!email || !password) {
    throw new AppError(400, "email and password are required");
  }

  const user = await User.findOne({ email: email.toLowerCase() }).select("+passwordHash");
  // Same error for "no such account" and "wrong password" — don't confirm which emails exist.
  if (!user || user.role !== "admin" || !user.passwordHash) {
    throw new AppError(401, "invalid credentials");
  }
  if (!(await comparePassword(password, user.passwordHash))) {
    throw new AppError(401, "invalid credentials");
  }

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
