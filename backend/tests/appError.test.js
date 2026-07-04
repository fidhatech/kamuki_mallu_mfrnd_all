import { describe, it, expect } from "@jest/globals";
import { AppError } from "../src/utils/AppError.js";

describe("AppError", () => {
  it("carries a status code and message", () => {
    const err = new AppError(404, "not found");
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(404);
    expect(err.message).toBe("not found");
  });
});
