import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import { migrateProviderPricing } from "../src/config/migrations.js";

const collection = () => mongoose.connection.collection("serviceproviderprofiles");

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

// Documents written before Phase 5 carry flat ratePerMinute* fields. The startup migration
// lifts them into pricing.* and drops the originals — a creator's rates must survive the
// upgrade untouched, because they are what the billing snapshot reads.
const insertLegacy = async (fields) => {
  const userId = new mongoose.Types.ObjectId();
  await collection().insertOne({ userId, updatedAt: new Date(), ...fields });
  return userId;
};

describe("migrateProviderPricing", () => {
  it("copies legacy rates into pricing.* and unsets the old fields", async () => {
    const userId = await insertLegacy({ ratePerMinuteAudio: 8, ratePerMinuteVideo: 20 });

    const migrated = await migrateProviderPricing();
    expect(migrated).toBe(1);

    const raw = await collection().findOne({ userId });
    expect(raw.pricing.audioPerMinute).toBe(8);
    expect(raw.pricing.videoPerMinute).toBe(20);
    expect(raw.ratePerMinuteAudio).toBeUndefined();
    expect(raw.ratePerMinuteVideo).toBeUndefined();
  });

  it("fills the prices Phase 5 adds with zero", async () => {
    const userId = await insertLegacy({ ratePerMinuteAudio: 5, ratePerMinuteVideo: 5 });
    await migrateProviderPricing();

    const profile = await ServiceProviderProfile.findOne({ userId });
    expect(profile.pricing.chatPerMinute).toBe(0);
    expect(profile.pricing.subscriptionWeekly).toBe(0);
  });

  it("treats a missing legacy rate as zero rather than null", async () => {
    const userId = await insertLegacy({ ratePerMinuteAudio: 7 });
    await migrateProviderPricing();

    const raw = await collection().findOne({ userId });
    expect(raw.pricing.audioPerMinute).toBe(7);
    expect(raw.pricing.videoPerMinute).toBe(0);
  });

  it("is idempotent — a second run migrates nothing and changes nothing", async () => {
    const userId = await insertLegacy({ ratePerMinuteAudio: 8, ratePerMinuteVideo: 20 });
    await migrateProviderPricing();

    expect(await migrateProviderPricing()).toBe(0);

    const raw = await collection().findOne({ userId });
    expect(raw.pricing.audioPerMinute).toBe(8);
    expect(raw.pricing.videoPerMinute).toBe(20);
  });

  it("never clobbers a profile already written in the new shape", async () => {
    const profile = await ServiceProviderProfile.create({
      userId: new mongoose.Types.ObjectId(),
      pricing: { audioPerMinute: 3, videoPerMinute: 4, chatPerMinute: 5, subscriptionWeekly: 6 },
    });

    await migrateProviderPricing();

    const after = await ServiceProviderProfile.findById(profile._id);
    expect(after.pricing.toObject()).toMatchObject({
      audioPerMinute: 3,
      videoPerMinute: 4,
      chatPerMinute: 5,
      subscriptionWeekly: 6,
    });
  });
});
