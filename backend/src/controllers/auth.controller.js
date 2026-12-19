import {
  issueChallenge,
  resendChallenge,
  verifyChallenge,
} from "../services/otp/otpService.js";
import { availableChannels, DEFAULT_CHANNEL } from "../services/otp/channels/index.js";
import {
  resolveVerifiedPhone,
  resolveGoogleSignIn,
  resolveAppleSignIn,
  completeSignup,
  loginAdmin,
  sanitizeUser,
  updateOwnProfile,
} from "../services/authService.js";
import { clientIp } from "../services/auditService.js";
import { deleteOwnAccount } from "../services/accountService.js";
import { normalizePhone } from "../utils/phone.js";
import { requestClientApp } from "../utils/clientApp.js";
import User from "../models/User.js";
import { AppError } from "../utils/AppError.js";
import { clearSessionCookie, setSessionCookie } from "../utils/authCookie.js";

export const getChannels = (req, res) => {
  res.status(200).json({ channels: availableChannels(), default: DEFAULT_CHANNEL });
};

export const requestOtp = async (req, res) => {
  const { phone, channel } = req.body;
  const normalized = normalizePhone(phone);
  const result = await issueChallenge({ phone: normalized, channel: channel || DEFAULT_CHANNEL });
  res.status(200).json({ phone: normalized, ...result });
};

export const resendOtp = async (req, res) => {
  const { challengeId, channel } = req.body;
  if (!challengeId) {
    throw new AppError(400, "challengeId is required");
  }
  const result = await resendChallenge({ challengeId, channel: channel || DEFAULT_CHANNEL });
  res.status(200).json(result);
};

export const verifyOtp = async (req, res) => {
  const { challengeId, code } = req.body;
  if (!challengeId) {
    throw new AppError(400, "challengeId is required");
  }

  const { phone, isBypass, bypass } = await verifyChallenge({ challengeId, code });
  const result = await resolveVerifiedPhone({ phone, isBypass, bypass, ip: clientIp(req), app: requestClientApp(req) });
  res.status(200).json(result);
};

export const googleSignIn = async (req, res) => {
  const result = await resolveGoogleSignIn({ idToken: req.body?.idToken, app: requestClientApp(req) });
  res.status(200).json(result);
};

export const appleSignIn = async (req, res) => {
  const result = await resolveAppleSignIn({ idToken: req.body?.idToken, app: requestClientApp(req) });
  res.status(200).json(result);
};

export const signupComplete = async (req, res) => {
  const { signupToken, name, role, email } = req.body;
  const result = await completeSignup({ signupToken, name, role, email, app: requestClientApp(req) });
  res.status(201).json(result);
};

export const login = async (req, res) => {
  const { email, password } = req.body;
  const result = await loginAdmin({ email, password, ip: clientIp(req) });
  setSessionCookie(res, result.token);
  res.status(200).json(result);
};

/** Ends a cookie session. An HttpOnly cookie can't be removed by page script, so this has to. */
export const logout = (req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
};

export const me = async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user || user.deletedAt) {
    throw new AppError(404, "account not found");
  }
  res.status(200).json({ user: await sanitizeUser(user) });
};

export const patchMe = async (req, res) => {
  const { name, profilePhotoId, dateOfBirth } = req.body ?? {};
  res.status(200).json({
    user: await updateOwnProfile(req.user.id, { name, profilePhotoId, dateOfBirth }),
  });
};

export const deleteMe = async (req, res) => {
  await deleteOwnAccount(req.user.id, { ip: clientIp(req) });
  res.status(204).end();
};
