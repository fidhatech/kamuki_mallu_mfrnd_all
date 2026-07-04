import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import User from "../src/models/User.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Wallet from "../src/models/Wallet.js";
import WalletTransaction from "../src/models/WalletTransaction.js";

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("User", () => {
  it("requires email, passwordHash, name, and role", async () => {
    await expect(User.create({})).rejects.toThrow();
  });

  it("rejects a duplicate email", async () => {
    await User.create({ email: "a@test.com", passwordHash: "x", name: "A", role: "user" });
    await expect(
      User.create({ email: "a@test.com", passwordHash: "y", name: "B", role: "user" })
    ).rejects.toThrow();
  });

  it("excludes passwordHash from default queries", async () => {
    await User.create({ email: "b@test.com", passwordHash: "x", name: "B", role: "user" });
    const found = await User.findOne({ email: "b@test.com" });
    expect(found.passwordHash).toBeUndefined();
  });

  it("rejects an invalid role", async () => {
    await expect(
      User.create({ email: "c@test.com", passwordHash: "x", name: "C", role: "superadmin" })
    ).rejects.toThrow();
  });
});

describe("ServiceProviderProfile", () => {
  it("defaults audio and video rates to 0 and enforces one profile per user", async () => {
    const userId = new mongoose.Types.ObjectId();
    const profile = await ServiceProviderProfile.create({ userId });
    expect(profile.ratePerMinuteAudio).toBe(0);
    expect(profile.ratePerMinuteVideo).toBe(0);
    await expect(ServiceProviderProfile.create({ userId })).rejects.toThrow();
  });
});

describe("Wallet", () => {
  it("defaults balance to 0 and enforces one wallet per user", async () => {
    const userId = new mongoose.Types.ObjectId();
    const wallet = await Wallet.create({ userId });
    expect(wallet.balance).toBe(0);
    await expect(Wallet.create({ userId })).rejects.toThrow();
  });
});

describe("WalletTransaction", () => {
  it("requires a valid type enum value", async () => {
    const wallet = await Wallet.create({ userId: new mongoose.Types.ObjectId() });
    await expect(
      WalletTransaction.create({
        walletId: wallet._id,
        userId: wallet.userId,
        type: "not_a_real_type",
        amount: 10,
        balanceAfter: 10,
      })
    ).rejects.toThrow();
  });

  it("stores a valid transaction", async () => {
    const wallet = await Wallet.create({ userId: new mongoose.Types.ObjectId() });
    const txn = await WalletTransaction.create({
      walletId: wallet._id,
      userId: wallet.userId,
      type: "seed",
      amount: 500,
      balanceAfter: 500,
    });
    expect(txn.type).toBe("seed");
    expect(txn.amount).toBe(500);
  });
});
