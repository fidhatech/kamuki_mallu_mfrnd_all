import { describe, it, expect } from "@jest/globals";
import { AppError } from "../src/utils/AppError.js";

describe("AppError", () => {
  it("carries a status code and message", () => {
    const err = new AppError(404, "not found");
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(404);
    expect(err.message).toBe("not found");
  });

  it("carries an optional machine-readable code and details", () => {
    const err = new AppError(429, "slow down", "TOO_MANY_ATTEMPTS", { retryAfterMinutes: 3 });
    expect(err.code).toBe("TOO_MANY_ATTEMPTS");
    expect(err.details).toEqual({ retryAfterMinutes: 3 });
  });
});
