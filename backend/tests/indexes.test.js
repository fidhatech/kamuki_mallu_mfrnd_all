import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import { connectTestDb, closeTestDb } from "./helpers/testDb.js";
import WalletTransaction from "../src/models/WalletTransaction.js";
import Call from "../src/models/Call.js";
import ChatSession from "../src/models/ChatSession.js";
import User from "../src/models/User.js";
import { ensureWalletTransactionIndexes } from "../src/config/indexes.js";

// Guards the indexing work directly: every read-heavy aggregate in adminInsightsService.js,
// moderationService.js and providerProfileService.js filters WalletTransaction by `type`
// (several of them platform-wide, with no userId at all), and the admin dashboard's analytics
// time series filters Call/ChatSession/User by createdAt alone with no other equality field —
// none of that was covered before this change, and this test exists so it can't silently
// regress back to a collection scan.
const names = (indexes) => indexes.map((ix) => ix.name).sort();

beforeAll(async () => {
  await connectTestDb();
  // autoIndex is asynchronous in the background on connect — sync explicitly so the
  // assertions below aren't racing it.
  await Promise.all([
    WalletTransaction.syncIndexes(),
    Call.syncIndexes(),
    ChatSession.syncIndexes(),
    User.syncIndexes(),
  ]);
});

afterAll(async () => {
  await closeTestDb();
});

describe("WalletTransaction indexes", () => {
  it("has the type-inclusive compound indexes every aggregate needs", async () => {
    const indexes = await WalletTransaction.collection.indexes();
    expect(names(indexes)).toEqual(
      expect.arrayContaining(["userId_1_createdAt_-1", "type_1_createdAt_-1", "userId_1_type_1_createdAt_-1"])
    );
  });

  it("no longer carries the walletId index — nothing in the codebase ever queries by it", async () => {
    const indexes = await WalletTransaction.collection.indexes();
    expect(names(indexes)).not.toContain("walletId_1_createdAt_-1");
  });

  it("ensureWalletTransactionIndexes() is safe to call again (idempotent, no throw)", async () => {
    await expect(ensureWalletTransactionIndexes()).resolves.toBeUndefined();
  });
});

describe("Analytics-time-series indexes (date range with no other equality filter)", () => {
  it("Call has a plain createdAt index", async () => {
    expect(names(await Call.collection.indexes())).toContain("createdAt_-1");
  });

  it("ChatSession has a plain createdAt index", async () => {
    expect(names(await ChatSession.collection.indexes())).toContain("createdAt_-1");
  });

  it("User has a plain createdAt index", async () => {
    expect(names(await User.collection.indexes())).toContain("createdAt_-1");
  });
});
