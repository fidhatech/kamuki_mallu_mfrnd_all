import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import Wallet from "../src/models/Wallet.js";
import WalletTransaction from "../src/models/WalletTransaction.js";
import { applyTransaction, getWalletSnapshot } from "../src/services/walletService.js";
import { AppError } from "../src/utils/AppError.js";

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("applyTransaction", () => {
  it("creates a wallet on first credit and records the ledger row", async () => {
    const userId = new mongoose.Types.ObjectId();
    const { wallet, transaction } = await applyTransaction(userId, "seed", 500);

    expect(wallet.balance).toBe(500);
    expect(transaction.type).toBe("seed");
    expect(transaction.amount).toBe(500);
    expect(transaction.balanceAfter).toBe(500);
    expect(transaction.walletId.toString()).toBe(wallet._id.toString());

    const stored = await WalletTransaction.findById(transaction._id);
    expect(stored).not.toBeNull();
  });

  it("accumulates balance across multiple credits", async () => {
    const userId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 500);
    const { wallet } = await applyTransaction(userId, "topup", 250);
    expect(wallet.balance).toBe(750);
  });

  it("debits an existing wallet with sufficient balance", async () => {
    const userId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 500);
    const { wallet, transaction } = await applyTransaction(userId, "call_debit", -120);
    expect(wallet.balance).toBe(380);
    expect(transaction.amount).toBe(-120);
    expect(transaction.balanceAfter).toBe(380);
  });

  it("rejects a debit that would take balance negative", async () => {
    const userId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 100);
    await expect(applyTransaction(userId, "call_debit", -200)).rejects.toThrow(AppError);
    const wallet = await Wallet.findOne({ userId });
    expect(wallet.balance).toBe(100);
  });

  it("rejects a debit against a wallet that doesn't exist", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(applyTransaction(userId, "call_debit", -50)).rejects.toThrow(AppError);
  });

  it("rejects a zero amount", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(applyTransaction(userId, "seed", 0)).rejects.toThrow(AppError);
  });

  it("rejects a non-integer amount", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(applyTransaction(userId, "seed", 12.5)).rejects.toThrow(AppError);
  });
});

describe("getWalletSnapshot", () => {
  it("returns the balance and recent transactions newest-first", async () => {
    const userId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 500);
    await applyTransaction(userId, "topup", 250);
    await applyTransaction(userId, "call_debit", -100);

    const snap = await getWalletSnapshot(userId);
    expect(snap.balance).toBe(650);
    expect(snap.transactions).toHaveLength(3);
    expect(snap.transactions[0].type).toBe("call_debit");
    expect(snap.transactions[0].amount).toBe(-100);
    expect(snap.transactions[0].balanceAfter).toBe(650);
  });

  it("caps the transaction list at the requested limit", async () => {
    const userId = new mongoose.Types.ObjectId();
    for (let i = 0; i < 5; i++) await applyTransaction(userId, "topup", 10);
    const snap = await getWalletSnapshot(userId, { limit: 2 });
    expect(snap.transactions).toHaveLength(2);
  });

  it("throws 404 when the user has no wallet", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(getWalletSnapshot(userId)).rejects.toThrow(AppError);
  });
});
