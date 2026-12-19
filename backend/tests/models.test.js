import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import User from "../src/models/User.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Wallet from "../src/models/Wallet.js";
import WalletTransaction from "../src/models/WalletTransaction.js";

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("User", () => {
  it("requires name and role", async () => {
    await expect(User.create({})).rejects.toThrow();
  });

  it("requires a phone for user and service_provider accounts", async () => {
    await expect(User.create({ name: "A", role: "user" })).rejects.toThrow(/phone is required/);
  });

  it("requires email and passwordHash for admin accounts", async () => {
    await expect(User.create({ name: "A", role: "admin" })).rejects.toThrow(/email is required/);
  });

  it("creates a phone-only user with no email or password", async () => {
    const user = await User.create({ phone: "+919000000001", name: "A", role: "user" });
    expect(user.email).toBeUndefined();
    expect(user.phone).toBe("+919000000001");
  });

  it("creates an admin with no phone", async () => {
    const admin = await User.create({
      email: "admin@test.com",
      passwordHash: "x",
      name: "Admin",
      role: "admin",
    });
    expect(admin.phone).toBeUndefined();
  });

  it("rejects a duplicate phone", async () => {
    await User.create({ phone: "+919000000002", name: "A", role: "user" });
    await expect(
      User.create({ phone: "+919000000002", name: "B", role: "user" })
    ).rejects.toThrow();
  });

  // The partial index is the whole point: a plain unique index would reject the second
  // phone-only account because Mongo treats both missing emails as duplicate nulls.
  it("allows many users with no email at all", async () => {
    await User.create({ phone: "+919000000003", name: "A", role: "user" });
    await User.create({ phone: "+919000000004", name: "B", role: "user" });
    expect(await User.countDocuments()).toBe(2);
  });

  it("rejects a duplicate email when one is present", async () => {
    await User.create({ phone: "+919000000005", email: "dup@test.com", name: "A", role: "user" });
    await expect(
      User.create({ phone: "+919000000006", email: "dup@test.com", name: "B", role: "user" })
    ).rejects.toThrow();
  });

  it("excludes passwordHash from default queries", async () => {
    await User.create({ email: "b@test.com", passwordHash: "x", name: "B", role: "admin" });
    const found = await User.findOne({ email: "b@test.com" });
    expect(found.passwordHash).toBeUndefined();
  });

  it("rejects an invalid role", async () => {
    await expect(
      User.create({ phone: "+919000000007", name: "C", role: "superadmin" })
    ).rejects.toThrow();
  });
});

describe("ServiceProviderProfile", () => {
  it("leaves prices unset (admin-set, never a default) and enforces one profile per user", async () => {
    const userId = new mongoose.Types.ObjectId();
    const profile = await ServiceProviderProfile.create({ userId });
    expect(profile.pricing.audioPerMinute).toBeUndefined();
    expect(profile.pricing.videoPerMinute).toBeUndefined();
    expect(profile.commission.audio).toBe(0);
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
