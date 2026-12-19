import { describe, it, expect, beforeAll, afterEach, afterAll, jest } from "@jest/globals";
import {
  connectTestReplSet,
  clearTestReplSet,
  closeTestReplSet,
} from "./helpers/testDbReplSet.js";
import {
  startBilling,
  stopBilling,
  isBilling,
  clearAllBilling,
} from "../src/services/sessionBillingService.js";
import { provisionUser } from "../src/services/authService.js";
import { applyTransaction } from "../src/services/walletService.js";
import Wallet from "../src/models/Wallet.js";
import WalletTransaction from "../src/models/WalletTransaction.js";

// Calls and chat are the same billing problem. Two divergent copies of this logic is
// exactly how a platform ends up charging for one feature and not the other, so it lives
// here once and both realtime handlers drive it.

// A tick has to comfortably outlast a Mongo transaction. At 60ms these tests passed alone
// and failed under a 35-suite parallel run, because a transaction on a saturated machine
// takes longer than the interval and the expected tick count never arrives in time.
const TICK_MS = 150;

// These are the only tests in the repo that wait on a real interval, and they run alongside
// 34 other suites each holding its own in-memory Mongo. The default 5s is not enough headroom
// on a loaded machine.
jest.setTimeout(30_000);

let phoneSeq = 0;
const uniquePhone = () => `+9194${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

const makeUser = async (role, balance = 0) => {
  const user = await provisionUser({ phone: uniquePhone(), name: role, role });
  if (balance > 0) await applyTransaction(user._id, "seed", balance, "test");
  return user;
};

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Poll until a condition holds, or fail loudly with what it was still waiting for. */
const waitUntil = async (predicate, label, timeoutMs = 8000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await waitMs(20);
  }
  throw new Error(`timed out waiting for: ${label}`);
};

// Timing-sampled assertions ("wait 2.5 ticks, then count") flake the moment the machine is
// busy. These tests instead stop billing from inside the Nth tick, so the numbers are exact.
const billUntilTick = (sessionId, options, nth) => {
  const ticks = [];
  return new Promise((resolve, reject) => {
    const bail = setTimeout(
      () => reject(new Error(`only ${ticks.length}/${nth} ticks arrived for ${sessionId}`)),
      25_000,
    );
    startBilling({
      ...options,
      sessionId,
      tickMs: TICK_MS,
      onTick: (payload) => {
        ticks.push(payload);
        if (ticks.length >= nth) {
          clearTimeout(bail);
          stopBilling(sessionId);
          resolve(ticks);
        }
      },
    });
  });
};

beforeAll(async () => {
  await connectTestReplSet();
});

afterEach(async () => {
  clearAllBilling();
  await clearTestReplSet();
});

afterAll(async () => {
  clearAllBilling();
  await closeTestReplSet();
});

describe("startBilling", () => {
  it("moves credits from payer to payee once per tick, inside one transaction", async () => {
    const payer = await makeUser("user", 100);
    const payee = await makeUser("service_provider");

    const ticks = await billUntilTick(
      "session-1",
      {
        sessionType: "chat",
        payerId: payer._id,
        payeeId: payee._id,
        rate: 10,
      },
      2
    );

    expect(ticks).toHaveLength(2);
    expect((await Wallet.findOne({ userId: payer._id })).balance).toBe(80);
    expect((await Wallet.findOne({ userId: payee._id })).balance).toBe(20);
  });

  it("credits the payee net of the commission snapshot, platform share rounded up", async () => {
    const payer = await makeUser("user", 100);
    const payee = await makeUser("service_provider");

    await billUntilTick(
      "session-commission",
      { sessionType: "call", payerId: payer._id, payeeId: payee._id, rate: 5, commissionPct: 30 },
      2
    );

    // 30% of 5 = 1.5 → platform keeps 2, creator gets 3 per minute. The payer pays in full.
    expect((await Wallet.findOne({ userId: payer._id })).balance).toBe(90);
    expect((await Wallet.findOne({ userId: payee._id })).balance).toBe(6);
  });

  it("prepays the first block the moment billing starts, before any tick", async () => {
    const payer = await makeUser("user", 100);
    const payee = await makeUser("service_provider");

    // An hour-long tick: anything charged within the test came from the prepaid first block.
    startBilling({
      sessionId: "session-prepaid",
      sessionType: "call",
      payerId: payer._id,
      payeeId: payee._id,
      rate: 7,
      blockSeconds: 3600,
      tickMs: 3_600_000,
    });

    await waitUntil(
      async () => (await Wallet.findOne({ userId: payer._id })).balance === 93,
      "the first block to be charged up front"
    );
    expect((await Wallet.findOne({ userId: payee._id })).balance).toBe(7);
  });

  it("ends a session straight away when the wallet can't cover the first block", async () => {
    const payer = await makeUser("user", 3);
    const payee = await makeUser("service_provider");
    let ended = false;

    startBilling({
      sessionId: "session-broke",
      sessionType: "chat",
      payerId: payer._id,
      payeeId: payee._id,
      rate: 5,
      tickMs: 3_600_000,
      onInsufficientBalance: () => {
        ended = true;
      },
    });

    await waitUntil(async () => ended, "onInsufficientBalance for the first block");
    expect(isBilling("session-broke")).toBe(false);
    expect((await Wallet.findOne({ userId: payer._id })).balance).toBe(3);
  });

  it("labels the ledger rows by session type", async () => {
    const payer = await makeUser("user", 100);
    const payee = await makeUser("service_provider");

    await billUntilTick(
      "session-chat",
      { sessionType: "chat", payerId: payer._id, payeeId: payee._id, rate: 5 },
      1
    );

    const debit = await WalletTransaction.findOne({ userId: payer._id, type: "chat_debit" });
    const credit = await WalletTransaction.findOne({ userId: payee._id, type: "chat_credit" });
    expect(debit.amount).toBe(-5);
    expect(debit.reference).toBe("session-chat");
    expect(credit.amount).toBe(5);
  });

  it("uses call_debit / call_credit for a call session", async () => {
    const payer = await makeUser("user", 100);
    const payee = await makeUser("service_provider");

    await billUntilTick(
      "session-call",
      { sessionType: "call", payerId: payer._id, payeeId: payee._id, rate: 5 },
      1
    );

    expect(await WalletTransaction.findOne({ userId: payer._id, type: "call_debit" })).toBeTruthy();
    expect(
      await WalletTransaction.findOne({ userId: payee._id, type: "call_credit" })
    ).toBeTruthy();
  });

  it("reports the payer's balance after each tick", async () => {
    const payer = await makeUser("user", 30);
    const payee = await makeUser("service_provider");

    const ticks = await billUntilTick(
      "session-2",
      { sessionType: "call", payerId: payer._id, payeeId: payee._id, rate: 10 },
      1
    );

    expect(ticks[0].payerBalance).toBe(20);
  });

  it("starts no machinery at all for a free session", async () => {
    const payer = await makeUser("user", 100);
    const payee = await makeUser("service_provider");
    const ticks = [];

    const started = startBilling({
      sessionId: "free-session",
      sessionType: "chat",
      payerId: payer._id,
      payeeId: payee._id,
      rate: 0,
      tickMs: TICK_MS,
      onTick: (payload) => ticks.push(payload),
    });

    await waitMs(TICK_MS * 3);

    // Nothing to wait FOR here — the assertion is that nothing happened.
    expect(started).toBe(false);
    expect(isBilling("free-session")).toBe(false);
    expect(ticks).toHaveLength(0);
    expect(await WalletTransaction.countDocuments({ userId: payer._id, type: "chat_debit" })).toBe(
      0
    );
  });
});

describe("insufficient balance", () => {
  it("force-ends the session and stops ticking", async () => {
    const payer = await makeUser("user", 15);
    const payee = await makeUser("service_provider");
    const ticks = [];
    let endedWith = null;

    startBilling({
      sessionId: "session-3",
      sessionType: "chat",
      payerId: payer._id,
      payeeId: payee._id,
      rate: 10,
      tickMs: TICK_MS,
      onTick: (payload) => ticks.push(payload),
      onInsufficientBalance: () => {
        endedWith = "insufficient_balance";
      },
    });

    await waitUntil(() => endedWith !== null, "the session to force-end");

    expect(endedWith).toBe("insufficient_balance");
    expect(isBilling("session-3")).toBe(false);
    // One full minute billed; the second is refused whole. No partial minute is ever charged.
    expect(ticks).toHaveLength(1);
    expect((await Wallet.findOne({ userId: payer._id })).balance).toBe(5);
  });

  it("never leaves a half-applied transaction — the payee is not credited for a refused minute", async () => {
    const payer = await makeUser("user", 5);
    const payee = await makeUser("service_provider");

    startBilling({
      sessionId: "session-4",
      sessionType: "call",
      payerId: payer._id,
      payeeId: payee._id,
      rate: 10,
      tickMs: TICK_MS,
      onTick: () => {},
      onInsufficientBalance: () => {},
    });

    await waitUntil(() => !isBilling("session-4"), "billing to stop");

    expect((await Wallet.findOne({ userId: payer._id })).balance).toBe(5);
    // Provisioning gives every account a wallet, so the payee's exists — what matters is
    // that nothing was written to it for a minute the payer could not afford.
    expect((await Wallet.findOne({ userId: payee._id })).balance).toBe(0);
    expect(await WalletTransaction.countDocuments({ userId: payee._id })).toBe(0);
  });

  it("calls onInsufficientBalance exactly once", async () => {
    const payer = await makeUser("user", 0);
    const payee = await makeUser("service_provider");
    await applyTransaction(payer._id, "seed", 1, "test");
    let calls = 0;

    startBilling({
      sessionId: "session-5",
      sessionType: "chat",
      payerId: payer._id,
      payeeId: payee._id,
      rate: 10,
      tickMs: TICK_MS,
      onTick: () => {},
      onInsufficientBalance: () => {
        calls += 1;
      },
    });

    await waitUntil(() => calls > 0, "onInsufficientBalance to fire");
    // Then give it room to (wrongly) fire again.
    await waitMs(TICK_MS * 3);
    expect(calls).toBe(1);
  });
});

describe("stopBilling", () => {
  it("stops further ticks", async () => {
    const payer = await makeUser("user", 1000);
    const payee = await makeUser("service_provider");

    const ticks = await billUntilTick(
      "session-6",
      { sessionType: "call", payerId: payer._id, payeeId: payee._id, rate: 1 },
      1
    );

    await waitMs(TICK_MS * 3);

    expect(ticks).toHaveLength(1);
    expect(isBilling("session-6")).toBe(false);
    expect((await Wallet.findOne({ userId: payer._id })).balance).toBe(999);
  });

  it("is safe to call for a session that was never billing", () => {
    expect(() => stopBilling("never-existed")).not.toThrow();
  });

  it("is safe to call twice", async () => {
    const payer = await makeUser("user", 100);
    const payee = await makeUser("service_provider");

    startBilling({
      sessionId: "session-7",
      sessionType: "call",
      payerId: payer._id,
      payeeId: payee._id,
      rate: 1,
      tickMs: TICK_MS,
      onTick: () => {},
    });

    stopBilling("session-7");
    expect(() => stopBilling("session-7")).not.toThrow();
  });
});

describe("resilience", () => {
  it("keeps the session alive through a non-billing failure rather than ending it", async () => {
    // A missing wallet row raises a 404, not the 422 that means "out of credits" — it
    // stands in for any infrastructure fault (a dropped connection, a standalone mongod
    // with no transaction support). Phase 3 logged those and let the session continue
    // unbilled; the extraction preserves that rather than silently changing when a call
    // drops on a transient blip.
    const payer = await makeUser("user", 0);
    const payee = await makeUser("service_provider");
    await Wallet.deleteOne({ userId: payer._id });
    let ended = false;

    startBilling({
      sessionId: "session-8",
      sessionType: "call",
      payerId: payer._id,
      payeeId: payee._id,
      rate: 10,
      tickMs: TICK_MS,
      onTick: () => {},
      onInsufficientBalance: () => {
        ended = true;
      },
    });

    // Two ticks' worth of chances to wrongly end the session.
    await waitMs(TICK_MS * 3);

    expect(ended).toBe(false);
    expect(isBilling("session-8")).toBe(true);
    stopBilling("session-8");
  });

  it("tracks sessions independently", async () => {
    const payerA = await makeUser("user", 100);
    const payerB = await makeUser("user", 100);
    const payee = await makeUser("service_provider");
    const ticksA = [];
    const ticksB = [];

    startBilling({
      sessionId: "a",
      sessionType: "call",
      payerId: payerA._id,
      payeeId: payee._id,
      rate: 10,
      tickMs: TICK_MS,
      onTick: (p) => ticksA.push(p),
    });
    startBilling({
      sessionId: "b",
      sessionType: "chat",
      payerId: payerB._id,
      payeeId: payee._id,
      rate: 10,
      tickMs: TICK_MS,
      onTick: (p) => ticksB.push(p),
    });

    await waitUntil(() => ticksA.length >= 1 && ticksB.length >= 1, "both sessions to tick");
    stopBilling("a");
    const frozenA = ticksA.length;

    await waitUntil(() => ticksB.length > frozenA + 1, "session b to outpace the stopped one");
    stopBilling("b");

    expect(ticksA).toHaveLength(frozenA);
    expect(ticksB.length).toBeGreaterThan(frozenA);
  });
});
