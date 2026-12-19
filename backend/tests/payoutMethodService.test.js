import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import PayoutMethod from "../src/models/PayoutMethod.js";
import PayoutSetting from "../src/models/PayoutSetting.js";
import { list, add } from "../src/services/payoutMethodService.js";

beforeAll(async () => connectTestDb());
afterEach(async () => clearTestDb());
afterAll(async () => closeTestDb());

describe("payoutMethodService", () => {
  it("rejects an unknown type", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(add(userId, { type: "crypto", details: {} })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a UPI id with no @", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(add(userId, { type: "upi", details: { vpa: "not-a-vpa" } })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects an incomplete bank account", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(
      add(userId, { type: "bank_account", details: { accountNumber: "123" } })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("adds on the manual provider, verifying immediately and masking the bank label", async () => {
    await PayoutSetting.create({ provider: "manual" });
    const userId = new mongoose.Types.ObjectId();
    const method = await add(userId, {
      type: "bank_account",
      details: { accountHolderName: "A Creator", ifsc: "HDFC0000123", accountNumber: "000123456789" },
    });
    expect(method.verified).toBe(true);
    expect(method.label).toBe("•••• 6789");
    expect(method.isDefault).toBe(true);

    const stored = await PayoutMethod.findById(method.id);
    expect(stored.provider).toBe("manual");
    expect(stored.detailsSealed).not.toContain("000123456789");
  });

  it("only the first method for a user becomes the default", async () => {
    await PayoutSetting.create({ provider: "manual" });
    const userId = new mongoose.Types.ObjectId();
    await add(userId, { type: "upi", details: { vpa: "first@bank" } });
    const second = await add(userId, { type: "upi", details: { vpa: "second@bank" } });
    expect(second.isDefault).toBe(false);
  });

  it("list never returns detailsSealed or raw details", async () => {
    await PayoutSetting.create({ provider: "manual" });
    const userId = new mongoose.Types.ObjectId();
    await add(userId, { type: "upi", details: { vpa: "creator@okhdfcbank" } });
    const [method] = await list(userId);
    expect(method).not.toHaveProperty("detailsSealed");
    expect(Object.keys(method).sort()).toEqual(["id", "isDefault", "label", "type", "verified"]);
  });
});
