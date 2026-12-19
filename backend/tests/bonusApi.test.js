import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: WalletTransaction } = await import("../src/models/WalletTransaction.js");
const { default: CoinGrant } = await import("../src/models/CoinGrant.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");
const { markInterruptedGrants } = await import("../src/services/bonusService.js");
const { deleteOwnAccount } = await import("../src/services/accountService.js");
const { default: SignupBonusClaim } = await import("../src/models/SignupBonusClaim.js");

// Free coins: a welcome bonus for new accounts, admin grants to one account / a list / a role /
// a segment, and removals with a reason. All of it through the ledger, none of it twice.

const app = createApp();
let seq = 0;
const phone = () => `+9189${String(10000000 + (seq += 1)).slice(0, 8)}`;
let adminToken;
const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const balanceOf = async (id) => (await Wallet.findOne({ userId: id }))?.balance ?? 0;
const makeUser = (role = "user") => provisionUser({ phone: phone(), name: `${role}${seq}`, role });
const grant = (body) => asAdmin(request(app).post("/api/admin/bonus/grants")).send(body);

/** Background grants report progress on the grant; wait until it's done. */
const waitDone = async (id) => {
  for (let i = 0; i < 100; i += 1) {
    const g = await CoinGrant.findById(id);
    if (g.status !== "running") return g;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("grant never finished");
};

beforeAll(connectTestReplSet);
beforeEach(async () => {
  const admin = await User.create({
    email: `admin${(seq += 1)}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminToken = signToken({ id: admin._id, role: "admin" });
});
afterEach(clearTestReplSet);
afterAll(closeTestReplSet);

describe("welcome bonus", () => {
  it("is off by default, then credits each new account of the configured role once", async () => {
    const before = await makeUser();
    expect(await balanceOf(before._id)).toBe(0);

    const res = await asAdmin(request(app).patch("/api/admin/bonus/settings")).send({
      signupBonus: { user: 100 },
      signupMessage: "Welcome to the club",
    });
    expect(res.status).toBe(200);
    expect(res.body.signupBonus).toEqual({ user: 100, service_provider: 0 });

    const fan = await makeUser();
    const creator = await makeUser("service_provider");
    expect(fan.welcomeBonus).toBe(100);
    expect(await balanceOf(fan._id)).toBe(100);
    expect(await balanceOf(creator._id)).toBe(0);
    const row = await WalletTransaction.findOne({ userId: fan._id });
    expect(row).toMatchObject({ type: "signup_bonus", amount: 100, note: "Welcome to the club" });
    // Existing accounts are never back-filled.
    expect(await balanceOf(before._id)).toBe(0);
  });

  it("is paid once per phone number: deleting the account and signing up again pays nothing", async () => {
    await asAdmin(request(app).patch("/api/admin/bonus/settings")).send({ signupBonus: { user: 100, service_provider: 50 } });
    const number = phone();
    const first = await provisionUser({ phone: number, name: "First", role: "user" });
    expect(first.welcomeBonus).toBe(100);
    // Only a hash is kept, never the number itself.
    const claim = await SignupBonusClaim.findOne({ userId: first._id }).lean();
    expect(claim.identityHash).not.toContain(number.slice(1));

    await deleteOwnAccount(first._id);
    const again = await provisionUser({ phone: number, name: "Again", role: "user" });
    expect(again.welcomeBonus).toBe(0);
    expect(await balanceOf(again._id)).toBe(0);
    expect(await WalletTransaction.countDocuments({ userId: again._id, type: "signup_bonus" })).toBe(0);

    // Coming back in the other role doesn't pay either; a different number still does.
    await deleteOwnAccount(again._id);
    const asCreator = await provisionUser({ phone: number, name: "Host", role: "service_provider" });
    expect(asCreator.welcomeBonus).toBe(0);
    expect((await makeUser()).welcomeBonus).toBe(100);
  });

  it("remembers accounts paid before claims existed, when they are deleted", async () => {
    await asAdmin(request(app).patch("/api/admin/bonus/settings")).send({ signupBonus: { user: 100 } });
    const number = phone();
    const old = await provisionUser({ phone: number, name: "Old", role: "user" });
    await SignupBonusClaim.deleteMany({}); // as if paid before this change shipped

    await deleteOwnAccount(old._id);
    expect(await SignupBonusClaim.countDocuments()).toBe(1);
    const again = await provisionUser({ phone: number, name: "Again", role: "user" });
    expect(again.welcomeBonus).toBe(0);
  });

  it("is paid once per Google account too", async () => {
    await asAdmin(request(app).patch("/api/admin/bonus/settings")).send({ signupBonus: { user: 100 } });
    const first = await provisionUser({ googleId: "g-123", name: "G", role: "user" });
    expect(first.welcomeBonus).toBe(100);
    await deleteOwnAccount(first._id);
    const again = await provisionUser({ googleId: "g-123", name: "G", role: "user" });
    expect(again.welcomeBonus).toBe(0);
  });

  it("rejects bad amounts", async () => {
    for (const bad of [-1, 2.5, 2_000_000]) {
      const res = await asAdmin(request(app).patch("/api/admin/bonus/settings")).send({ signupBonus: { user: bad } });
      expect(res.status).toBe(400);
    }
  });
});

describe("grants", () => {
  it("pays a picked list right away, with the message on each ledger row", async () => {
    const a = await makeUser();
    const b = await makeUser("service_provider");
    const res = await grant({ target: { mode: "users", userIds: [a._id, b._id] }, amount: 50, message: "Diwali gift" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: "done", recipients: 2, processed: 2, totalCredits: 100 });
    expect(await balanceOf(a._id)).toBe(50);
    expect(await balanceOf(b._id)).toBe(50);
    expect(await WalletTransaction.findOne({ userId: a._id, type: "admin_grant" })).toMatchObject({
      note: "Diwali gift",
      reference: res.body.id,
    });
  });

  it("pays every account in a role in the background, and never an admin", async () => {
    const users = await Promise.all([makeUser(), makeUser(), makeUser()]);
    const creator = await makeUser("service_provider");
    const preview = await asAdmin(request(app).post("/api/admin/bonus/preview")).send({
      target: { mode: "all", roles: ["user"] },
      amount: 10,
    });
    expect(preview.body).toEqual({ recipients: 3, totalCredits: 30 });

    const res = await grant({ target: { mode: "all", roles: ["user"] }, amount: 10 });
    expect(res.status).toBe(202);
    const done = await waitDone(res.body.id);
    expect(done).toMatchObject({ status: "done", processed: 3, totalCredits: 30 });
    for (const u of users) expect(await balanceOf(u._id)).toBe(10);
    expect(await balanceOf(creator._id)).toBe(0);
  });

  it("targets segments: never topped up, and no spend within N days", async () => {
    const toppedUp = await makeUser();
    const fresh = await makeUser();
    await applyTransaction(toppedUp._id, "topup", 100, "order");
    await applyTransaction(toppedUp._id, "call_debit", -10, "call");

    const never = await asAdmin(request(app).post("/api/admin/bonus/preview")).send({
      target: { mode: "segment", roles: ["user"], segment: { kind: "never_topped_up" } },
    });
    expect(never.body.recipients).toBe(1);

    const res = await grant({
      target: { mode: "segment", roles: ["user"], segment: { kind: "no_spend_within", days: 7 } },
      amount: 5,
    });
    await waitDone(res.body.id);
    expect(await balanceOf(fresh._id)).toBe(5);
    expect(await balanceOf(toppedUp._id)).toBe(90);
  });

  it("an interrupted grant resumes without paying anyone twice", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const res = await grant({ target: { mode: "all", roles: ["user"] }, amount: 20 });
    await waitDone(res.body.id);
    // Simulate a restart mid-run: one account unpaid, the grant still marked running.
    await WalletTransaction.deleteOne({ userId: b._id, reference: res.body.id });
    await Wallet.updateOne({ userId: b._id }, { balance: 0 });
    await CoinGrant.updateOne({ _id: res.body.id }, { status: "running" });
    expect(await markInterruptedGrants()).toBe(1);

    const resumed = await asAdmin(request(app).post(`/api/admin/bonus/grants/${res.body.id}/resume`));
    expect(resumed.status).toBe(202);
    await waitDone(res.body.id);
    expect(await balanceOf(a._id)).toBe(20);
    expect(await balanceOf(b._id)).toBe(20);
    expect(await WalletTransaction.countDocuments({ reference: res.body.id })).toBe(2);
    expect((await asAdmin(request(app).post(`/api/admin/bonus/grants/${res.body.id}/resume`))).status).toBe(409);
  });

  it("rejects bad targets, bad amounts, empty matches and non-admins", async () => {
    expect((await grant({ target: { mode: "all", roles: [] }, amount: 5 })).status).toBe(400);
    expect((await grant({ target: { mode: "all", roles: ["admin"] }, amount: 5 })).status).toBe(400);
    expect((await grant({ target: { mode: "users", userIds: [] }, amount: 5 })).status).toBe(400);
    expect(
      (await grant({ target: { mode: "segment", roles: ["user"], segment: { kind: "joined_within" } }, amount: 5 })).status
    ).toBe(400);
    expect((await grant({ target: { mode: "all", roles: ["user"] }, amount: 0 })).status).toBe(400);
    expect((await grant({ target: { mode: "all", roles: ["user"] }, amount: 5 })).status).toBe(400); // nobody yet
    const u = await makeUser();
    const res = await request(app)
      .post("/api/admin/bonus/grants")
      .set("Authorization", `Bearer ${signToken({ id: u._id, role: "user" })}`)
      .send({ target: { mode: "users", userIds: [u._id] }, amount: 5 });
    expect(res.status).toBe(403);
  });
});

describe("removals", () => {
  it("takes coins back with a reason, never below zero, and shows in the history", async () => {
    const u = await makeUser();
    await applyTransaction(u._id, "topup", 30, "order");
    const deduct = (body) => asAdmin(request(app).post("/api/admin/bonus/deduct")).send(body);

    expect((await deduct({ userId: u._id, amount: 10 })).status).toBe(400); // no reason
    expect((await deduct({ userId: u._id, amount: 50, reason: "Refunded order" })).status).toBe(409);
    const ok = await deduct({ userId: u._id, amount: 10, reason: "Refunded order" });
    expect(ok.status).toBe(201);
    expect(await balanceOf(u._id)).toBe(20);
    expect(await WalletTransaction.findOne({ userId: u._id, type: "admin_deduct" })).toMatchObject({
      amount: -10,
      note: "Refunded order",
    });

    const history = await asAdmin(request(app).get("/api/admin/bonus/grants"));
    expect(history.body.grants).toHaveLength(1);
    expect(history.body.grants[0]).toMatchObject({ kind: "deduct", amount: 10, message: "Refunded order" });
  });
});
