import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Wallet from "../models/Wallet.js";
import { hashPassword } from "../services/authService.js";
import { applyTransaction } from "../services/walletService.js";
import { AppError } from "../utils/AppError.js";

const ROLES = ["admin", "user", "service_provider"];

export const seedUser = async (req, res) => {
  const {
    email,
    password,
    name,
    role,
    ratePerMinute,
    ratePerMinuteAudio,
    ratePerMinuteVideo,
    initialBalance,
  } = req.body;

  if (!email || !password || !name || !role) {
    throw new AppError(400, "email, password, name, and role are required");
  }
  if (!ROLES.includes(role)) {
    throw new AppError(400, `role must be one of: ${ROLES.join(", ")}`);
  }
  if (initialBalance !== undefined && !Number.isInteger(initialBalance)) {
    throw new AppError(400, "initialBalance must be an integer");
  }

  const normalizedEmail = email.toLowerCase();
  const passwordHash = await hashPassword(password);

  let user = await User.findOne({ email: normalizedEmail });
  let created = false;

  if (user) {
    user.name = name;
    user.role = role;
    user.passwordHash = passwordHash;
    await user.save();
  } else {
    user = await User.create({ email: normalizedEmail, passwordHash, name, role });
    created = true;
  }

  if (role === "service_provider") {
    // Legacy `ratePerMinute` sets both; the specific fields override it.
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: user._id },
      {
        ratePerMinuteAudio: ratePerMinuteAudio ?? ratePerMinute ?? 0,
        ratePerMinuteVideo: ratePerMinuteVideo ?? ratePerMinute ?? 0,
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
    user: { id: user._id, email: user.email, name: user.name, role: user.role },
    wallet: wallet ? { balance: wallet.balance } : null,
  });
};

export const seedTopup = async (req, res) => {
  const { email, amount } = req.body;

  if (!email || !Number.isInteger(amount) || amount === 0) {
    throw new AppError(400, "email and a non-zero integer amount are required");
  }

  const user = await User.findOne({ email: email.toLowerCase() });
  if (!user) {
    throw new AppError(404, "user not found");
  }

  const { wallet, transaction } = await applyTransaction(user._id, "topup", amount);

  res.status(200).json({
    user: { id: user._id, email: user.email },
    wallet: { balance: wallet.balance },
    transaction: {
      id: transaction._id,
      type: transaction.type,
      amount: transaction.amount,
      balanceAfter: transaction.balanceAfter,
    },
  });
};
