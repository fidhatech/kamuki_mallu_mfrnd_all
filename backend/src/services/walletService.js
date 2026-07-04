import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { AppError } from "../utils/AppError.js";

export const applyTransaction = async (userId, type, amount, reference = null) => {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new AppError(400, "amount must be a non-zero integer");
  }

  let wallet;
  if (amount < 0) {
    wallet = await Wallet.findOneAndUpdate(
      { userId, balance: { $gte: -amount } },
      { $inc: { balance: amount } },
      { returnDocument: "after" }
    );
    if (!wallet) {
      const exists = await Wallet.exists({ userId });
      if (!exists) throw new AppError(404, "wallet not found");
      throw new AppError(422, "insufficient balance");
    }
  } else {
    wallet = await Wallet.findOneAndUpdate(
      { userId },
      { $inc: { balance: amount } },
      { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }
    );
  }

  const transaction = await WalletTransaction.create({
    walletId: wallet._id,
    userId,
    type,
    amount,
    balanceAfter: wallet.balance,
    reference,
  });

  return { wallet, transaction };
};
