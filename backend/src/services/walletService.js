import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { AppError } from "../utils/AppError.js";

export const applyTransaction = async (userId, type, amount, reference = null, session = null, { note } = {}) => {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new AppError(400, "amount must be a non-zero integer");
  }

  const sessionOpt = session ? { session } : {};

  let wallet;
  if (amount < 0) {
    wallet = await Wallet.findOneAndUpdate(
      { userId, balance: { $gte: -amount } },
      { $inc: { balance: amount } },
      { returnDocument: "after", ...sessionOpt }
    );
    if (!wallet) {
      const exists = await Wallet.exists({ userId }).session(session);
      if (!exists) throw new AppError(404, "wallet not found");
      throw new AppError(422, "insufficient balance");
    }
  } else {
    wallet = await Wallet.findOneAndUpdate(
      { userId },
      { $inc: { balance: amount } },
      { returnDocument: "after", upsert: true, setDefaultsOnInsert: true, ...sessionOpt }
    );
  }

  const [transaction] = await WalletTransaction.create(
    [
      {
        walletId: wallet._id,
        userId,
        type,
        amount,
        balanceAfter: wallet.balance,
        reference,
        ...(note ? { note } : {}),
      },
    ],
    sessionOpt
  );

  return { wallet, transaction };
};

// Read-only snapshot of a user's wallet: current balance plus the most recent
// ledger entries (newest first). Throws 404 if the user has no wallet (e.g. admin).
export const getWalletSnapshot = async (userId, { limit = 20 } = {}) => {
  const wallet = await Wallet.findOne({ userId });
  if (!wallet) {
    throw new AppError(404, "wallet not found");
  }

  const transactions = await WalletTransaction.find({ userId })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit);

  return {
    balance: wallet.balance,
    transactions: transactions.map((t) => ({
      id: t._id.toString(),
      type: t.type,
      amount: t.amount,
      balanceAfter: t.balanceAfter,
      reference: t.reference ?? null,
      note: t.note ?? null,
      createdAt: t.createdAt,
    })),
  };
};
