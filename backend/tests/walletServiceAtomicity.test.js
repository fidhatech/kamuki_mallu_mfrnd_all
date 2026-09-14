import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";
import Wallet from "../src/models/Wallet.js";
import { applyTransaction } from "../src/services/walletService.js";

beforeAll(async () => {
  await connectTestReplSet();
});

afterEach(async () => {
  await clearTestReplSet();
});

afterAll(async () => {
  await closeTestReplSet();
});

describe("applyTransaction with a session (atomicity)", () => {
  it("rolls back an earlier write in the same transaction if a later one fails", async () => {
    const userId = new mongoose.Types.ObjectId();
    const otherUserId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 100);

    const session = await mongoose.startSession();
    await expect(
      session.withTransaction(async () => {
        await applyTransaction(userId, "call_debit", -50, null, session);
        await applyTransaction(otherUserId, "call_debit", -50, null, session);
      })
    ).rejects.toThrow();
    await session.endSession();

    const wallet = await Wallet.findOne({ userId });
    expect(wallet.balance).toBe(100);
  });

  it("commits both writes when the whole transaction succeeds", async () => {
    const callerId = new mongoose.Types.ObjectId();
    const providerId = new mongoose.Types.ObjectId();
    await applyTransaction(callerId, "seed", 100);

    const session = await mongoose.startSession();
    await session.withTransaction(async () => {
      await applyTransaction(callerId, "call_debit", -10, null, session);
      await applyTransaction(providerId, "call_credit", 10, null, session);
    });
    await session.endSession();

    const callerWallet = await Wallet.findOne({ userId: callerId });
    const providerWallet = await Wallet.findOne({ userId: providerId });
    expect(callerWallet.balance).toBe(90);
    expect(providerWallet.balance).toBe(10);
  });
});
