import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Wallet from "../models/Wallet.js";
import { hashPassword } from "../services/authService.js";
import { applyTransaction } from "../services/walletService.js";
import { normalizePhone } from "../utils/phone.js";
import { AppError } from "../utils/AppError.js";

const ROLES = ["admin", "user", "service_provider"];

export const seedUser = async (req, res) => {
  const {
    phone,
    email,
    password,
    name,
    role,
    ratePerMinute,
    ratePerMinuteAudio,
    ratePerMinuteVideo,
    initialBalance,
  } = req.body;

  if (!name || !role) {
    throw new AppError(400, "name and role are required");
  }
  if (!ROLES.includes(role)) {
    throw new AppError(400, `role must be one of: ${ROLES.join(", ")}`);
  }
  if (initialBalance !== undefined && !Number.isInteger(initialBalance)) {
    throw new AppError(400, "initialBalance must be an integer");
  }

  const isAdmin = role === "admin";
  if (isAdmin && (!email || !password)) {
    throw new AppError(400, "admin accounts require email and password");
  }
  if (!isAdmin && !phone) {
    throw new AppError(400, "user and service_provider accounts require phone");
  }

  const normalizedPhone = isAdmin ? undefined : normalizePhone(phone);
  const query = isAdmin ? { email: email.toLowerCase() } : { phone: normalizedPhone };

  let user = await User.findOne(query);
  let created = false;

  if (user) {
    user.name = name;
    user.role = role;
    if (email) user.email = email.toLowerCase();
    if (password) user.passwordHash = await hashPassword(password);
    await user.save();
  } else {
    user = await User.create({
      phone: normalizedPhone,
      phoneVerifiedAt: normalizedPhone ? new Date() : undefined,
      email: email ? email.toLowerCase() : undefined,
      passwordHash: password ? await hashPassword(password) : undefined,
      name,
      role,
    });
    created = true;
  }

  if (role === "service_provider") {
    // Legacy `ratePerMinute` sets both; the specific fields override it.
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: user._id },
      {
        // Seeding is dev-only tooling. A seeded creator is approved outright, or every
        // seeded provider would be invisible and uncallable the moment Phase 5's
        // verification gate landed.
        "verification.state": "approved",
        "pricing.audioPerMinute": ratePerMinuteAudio ?? ratePerMinute ?? 0,
        "pricing.videoPerMinute": ratePerMinuteVideo ?? ratePerMinute ?? 0,
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }

  let wallet = null;
  if (role === "user" || role === "service_provider") {
    wallet = await Wallet.findOneAndUpdate(
      { userId: user._id },
      {},
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );
    if (initialBalance) {
      ({ wallet } = await applyTransaction(user._id, "seed", initialBalance));
    }
  }

  res.status(created ? 201 : 200).json({
    user: {
      id: user._id,
      phone: user.phone ?? null,
      email: user.email ?? null,
      name: user.name,
      role: user.role,
    },
    wallet: wallet ? { balance: wallet.balance } : null,
  });
};

export const seedTopup = async (req, res) => {
  const { phone, email, amount } = req.body;

  if (!Number.isInteger(amount) || amount === 0) {
    throw new AppError(400, "a non-zero integer amount is required");
  }
  if (!phone && !email) {
    throw new AppError(400, "phone or email is required");
  }

  const query = phone ? { phone: normalizePhone(phone) } : { email: email.toLowerCase() };
  const user = await User.findOne(query);
  if (!user) {
    throw new AppError(404, "user not found");
  }

  const { wallet, transaction } = await applyTransaction(user._id, "topup", amount);

  res.status(200).json({
    user: { id: user._id, phone: user.phone ?? null, email: user.email ?? null },
    wallet: { balance: wallet.balance },
    transaction: {
      id: transaction._id,
      type: transaction.type,
      amount: transaction.amount,
      balanceAfter: transaction.balanceAfter,
    },
  });
};
