import { describe, it, expect } from "@jest/globals";
import * as manual from "../src/services/payout/providers/manual.js";

describe("payout manual provider", () => {
  it("is always configured", () => {
    expect(manual.isConfigured()).toBe(true);
  });

  it("verifies a fund account immediately, no external call", async () => {
    const result = await manual.validateFundAccount({ details: { accountNumber: "1234" } });
    expect(result).toEqual({ verified: true });
  });

  it("has no sendPayout — it is never called through the provider seam", () => {
    expect(manual.sendPayout).toBeUndefined();
  });
});
