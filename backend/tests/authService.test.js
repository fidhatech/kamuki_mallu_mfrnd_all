import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Wallet from "../src/models/Wallet.js";
import {
  hashPassword,
  comparePassword,
  signToken,
  verifyToken,
  registerUser,
  loginUser,
} from "../src/services/authService.js";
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

describe("password hashing", () => {
  it("hashes and verifies a matching password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await comparePassword("correct horse battery staple", hash)).toBe(true);
  });

  it("rejects a non-matching password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await comparePassword("wrong password", hash)).toBe(false);
  });
});

describe("JWT", () => {
  it("signs and verifies a round trip", () => {
    const token = signToken({ id: "abc123", role: "user" });
    const payload = verifyToken(token);
    expect(payload.sub).toBe("abc123");
    expect(payload.role).toBe("user");
  });

  it("throws on a tampered token", () => {
    const token = signToken({ id: "abc123", role: "user" });
    expect(() => verifyToken(token + "tampered")).toThrow();
  });
});

describe("registerUser", () => {
  it("creates a user and wallet for role 'user'", async () => {
    const user = await registerUser({
      email: "U@Test.com",
      password: "password123",
      name: "U Ser",
      role: "user",
    });
    expect(user.email).toBe("u@test.com");
    expect(user.role).toBe("user");
    expect(user.passwordHash).toBeUndefined();

    const wallet = await Wallet.findOne({ userId: user.id });
    expect(wallet).not.toBeNull();
    expect(wallet.balance).toBe(0);
  });

  it("creates a wallet and a ServiceProviderProfile for role 'service_provider'", async () => {
    const user = await registerUser({
      email: "provider@test.com",
      password: "password123",
      name: "Provider",
      role: "service_provider",
    });
    const profile = await ServiceProviderProfile.findOne({ userId: user.id });
    expect(profile).not.toBeNull();
    expect(profile.ratePerMinuteAudio).toBe(0);
    expect(profile.ratePerMinuteVideo).toBe(0);
    const wallet = await Wallet.findOne({ userId: user.id });
    expect(wallet).not.toBeNull();
  });

  it("rejects role 'admin'", async () => {
    await expect(
      registerUser({ email: "a@test.com", password: "password123", name: "A", role: "admin" })
    ).rejects.toThrow(AppError);
  });

  it("rejects a duplicate email", async () => {
    await registerUser({ email: "dup@test.com", password: "password123", name: "A", role: "user" });
    await expect(
      registerUser({ email: "dup@test.com", password: "password123", name: "B", role: "user" })
    ).rejects.toThrow(AppError);
  });
});

describe("loginUser", () => {
  it("returns a token and user for correct credentials", async () => {
    await registerUser({ email: "login@test.com", password: "password123", name: "L", role: "user" });
    const result = await loginUser({ email: "login@test.com", password: "password123" });
    expect(result.token).toEqual(expect.any(String));
    expect(result.user.email).toBe("login@test.com");
    const payload = verifyToken(result.token);
    expect(payload.role).toBe("user");
  });

  it("rejects a wrong password", async () => {
    await registerUser({ email: "login2@test.com", password: "password123", name: "L", role: "user" });
    await expect(loginUser({ email: "login2@test.com", password: "wrong" })).rejects.toThrow(AppError);
  });

  it("rejects a nonexistent email", async () => {
    await expect(loginUser({ email: "nobody@test.com", password: "password123" })).rejects.toThrow(
      AppError
    );
  });
});
