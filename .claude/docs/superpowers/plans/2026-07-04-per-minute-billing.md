# Per-Minute Call Billing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bill an `ongoing` call once per completed minute (caller debit, provider credit, atomically), force-end a call the instant its caller can't afford the next minute, push live billing updates to both participants, and make the database durable across a server restart.

**Architecture:** A `setInterval` per ongoing call (mirroring Phase 2's ring-timeout pattern) drives a billing tick that debits/credits inside a single Mongo transaction via an extended `walletService.applyTransaction`. A new startup step reconciles any `Call` left `ringing`/`ongoing` from before a restart, since those sockets are already gone and the DB would otherwise lie forever.

**Tech Stack:** Mongoose sessions/transactions (requires a replica-set-backed Mongo — `MongoMemoryReplSet` in tests), same socket.io-client integration test pattern as Phase 2.

## Global Constraints

- ES modules throughout.
- `walletService.applyTransaction`'s existing call sites (Phase 1 seed/topup, Phase 2 — there are none in Phase 2) must keep working unchanged — the new `session` parameter is optional and defaults to `null`.
- Mongo transactions require a replica set. The existing standalone `tests/helpers/testDb.js` (`MongoMemoryServer`) stays as-is for all 12 existing suites; only the new billing-related tests use a new replica-set-backed helper. Your real deployment's `MONGO_URI` must point at a replica-set-enabled Mongo (e.g. Atlas) for billing to work in production — this plan cannot configure that for you.
- No new REST endpoints in this phase; all new behavior is socket-driven or startup-driven.

---

## File Structure

New files, under `backend/`:

```
tests/helpers/testDbReplSet.js
src/services/callReconciliationService.js
tests/callReconciliation.test.js
tests/walletServiceAtomicity.test.js
tests/callBilling.test.js
```

Modified files:

```
backend/src/models/Call.js          — add minutesBilled, endReason fields
backend/tests/callModel.test.js     — tests for the two new fields
backend/src/services/walletService.js — add optional session param
backend/src/realtime/callRegistry.js  — add billingIntervalHandle + setBillingInterval
backend/tests/callRegistry.test.js    — tests for the new field/setter
backend/src/realtime/callHandlers.js  — billing tick start/stop/tick logic
backend/tests/callSocket.test.js      — 2 tests' provider rate changed to 0 (see Task 6)
backend/tests/setup.js                — add BILLING_TICK_MS=200
backend/src/index.js                  — call reconcileStaleCalls() at startup
```

---

### Task 1: Replica-set test DB helper

**Files:**
- Create: `backend/tests/helpers/testDbReplSet.js`

**Interfaces:**
- Produces: `connectTestReplSet()`, `clearTestReplSet()`, `closeTestReplSet()` — same contract as the existing `testDb.js` trio, but backed by `MongoMemoryReplSet` so transactions work. No test of its own (it's test infrastructure, exercised indirectly by every test file that uses it in later tasks).

- [ ] **Step 1: Create the helper**

Create `backend/tests/helpers/testDbReplSet.js`:
```js
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

let replSet;

export const connectTestReplSet = async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
};

export const clearTestReplSet = async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
};

export const closeTestReplSet = async () => {
  await mongoose.connection.close();
  await replSet.stop();
};
```

- [ ] **Step 2: Commit**

```bash
cd backend
git add tests/helpers/testDbReplSet.js
git commit -m "test: add replica-set-backed test DB helper for transaction tests"
```

---

### Task 2: Call model — minutesBilled and endReason

**Files:**
- Modify: `backend/src/models/Call.js`
- Modify: `backend/tests/callModel.test.js`

**Interfaces:**
- Produces: `Call.minutesBilled` (Number, default 0), `Call.endReason` (String enum: `"ended_by_participant"`, `"insufficient_balance"`, `"server_restart"`, optional).

- [ ] **Step 1: Write the failing tests**

Add to `backend/tests/callModel.test.js` (inside the existing `describe("Call", ...)` block, after the last `it`):
```js
  it("defaults minutesBilled to 0", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
    });
    expect(call.minutesBilled).toBe(0);
  });

  it("rejects an invalid endReason", async () => {
    await expect(
      Call.create({
        callerId: new mongoose.Types.ObjectId(),
        providerId: new mongoose.Types.ObjectId(),
        callType: "audio",
        ratePerMinuteSnapshot: 10,
        endReason: "because_i_said_so",
      })
    ).rejects.toThrow();
  });

  it("stores a valid endReason", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
      status: "ended",
      endReason: "insufficient_balance",
    });
    expect(call.endReason).toBe("insufficient_balance");
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npm test -- callModel.test.js`
Expected: FAIL — `minutesBilled` undefined is not `0`, and the invalid `endReason` doesn't throw yet (no enum constraint exists).

- [ ] **Step 3: Implement**

Modify `backend/src/models/Call.js` in full:
```js
import mongoose from "mongoose";

const callSchema = new mongoose.Schema(
  {
    callerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    callType: { type: String, enum: ["audio", "video"], required: true },
    status: {
      type: String,
      enum: ["ringing", "accepted", "rejected", "missed", "cancelled", "ongoing", "ended"],
      required: true,
      default: "ringing",
    },
    ratePerMinuteSnapshot: { type: Number, required: true, min: 0 },
    minutesBilled: { type: Number, default: 0 },
    endReason: {
      type: String,
      enum: ["ended_by_participant", "insufficient_balance", "server_restart"],
    },
    startedAt: { type: Date },
    endedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

callSchema.index({ callerId: 1, createdAt: -1 });
callSchema.index({ providerId: 1, createdAt: -1 });

export default mongoose.model("Call", callSchema);
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- callModel.test.js`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add src/models/Call.js tests/callModel.test.js
git commit -m "feat: add minutesBilled and endReason to Call model"
```

---

### Task 3: walletService session support + atomicity test

**Files:**
- Modify: `backend/src/services/walletService.js`
- Create: `backend/tests/walletServiceAtomicity.test.js`

**Interfaces:**
- Consumes: `connectTestReplSet`/`clearTestReplSet`/`closeTestReplSet` (Task 1).
- Produces: `applyTransaction(userId, type, amount, reference = null, session = null)` — identical behavior to before when `session` is omitted; when provided, every read/write inside runs against that Mongo session so it can participate in a caller-managed transaction.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/walletServiceAtomicity.test.js`:
```js
import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";
import Wallet from "../src/models/Wallet.js";
import { applyTransaction } from "../src/services/walletService.js";

beforeAll(async () => {
  await connectTestReplSet();
});

afterEach(async () => {
  await clearTestReplSet();
});

afterAll(async () => {
  await closeTestReplSet();
});

describe("applyTransaction with a session (atomicity)", () => {
  it("rolls back an earlier write in the same transaction if a later one fails", async () => {
    const userId = new mongoose.Types.ObjectId();
    const otherUserId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 100);

    const session = await mongoose.startSession();
    await expect(
      session.withTransaction(async () => {
        await applyTransaction(userId, "call_debit", -50, null, session);
        await applyTransaction(otherUserId, "call_debit", -50, null, session);
      })
    ).rejects.toThrow();
    await session.endSession();

    const wallet = await Wallet.findOne({ userId });
    expect(wallet.balance).toBe(100);
  });

  it("commits both writes when the whole transaction succeeds", async () => {
    const callerId = new mongoose.Types.ObjectId();
    const providerId = new mongoose.Types.ObjectId();
    await applyTransaction(callerId, "seed", 100);

    const session = await mongoose.startSession();
    await session.withTransaction(async () => {
      await applyTransaction(callerId, "call_debit", -10, null, session);
      await applyTransaction(providerId, "call_credit", 10, null, session);
    });
    await session.endSession();

    const callerWallet = await Wallet.findOne({ userId: callerId });
    const providerWallet = await Wallet.findOne({ userId: providerId });
    expect(callerWallet.balance).toBe(90);
    expect(providerWallet.balance).toBe(10);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- walletServiceAtomicity.test.js`
Expected: FAIL — the second `applyTransaction` call gets a 5th argument `walletService.js` doesn't accept yet, but since JS ignores extra args, it will actually run *without* using the session (both writes happen outside the transaction), so the rollback assertion fails: the first debit will have actually persisted (`wallet.balance` will be `50`, not the expected `100`).

- [ ] **Step 3: Implement**

Modify `backend/src/services/walletService.js` in full:
```js
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { AppError } from "../utils/AppError.js";

export const applyTransaction = async (userId, type, amount, reference = null, session = null) => {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new AppError(400, "amount must be a non-zero integer");
  }

  const sessionOpt = session ? { session } : {};

  let wallet;
  if (amount < 0) {
    wallet = await Wallet.findOneAndUpdate(
      { userId, balance: { $gte: -amount } },
      { $inc: { balance: amount } },
      { returnDocument: "after", ...sessionOpt }
    );
    if (!wallet) {
      const exists = await Wallet.exists({ userId }).session(session);
      if (!exists) throw new AppError(404, "wallet not found");
      throw new AppError(422, "insufficient balance");
    }
  } else {
    wallet = await Wallet.findOneAndUpdate(
      { userId },
      { $inc: { balance: amount } },
      { returnDocument: "after", upsert: true, setDefaultsOnInsert: true, ...sessionOpt }
    );
  }

  const [transaction] = await WalletTransaction.create(
    [
      {
        walletId: wallet._id,
        userId,
        type,
        amount,
        balanceAfter: wallet.balance,
        reference,
      },
    ],
    sessionOpt
  );

  return { wallet, transaction };
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- walletServiceAtomicity.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Run the existing wallet service tests to confirm no regression**

Run: `npm test -- walletService.test.js`
Expected: PASS (7 tests, unchanged — `session` defaults to `null` for every existing call site)

- [ ] **Step 6: Commit**

```bash
git add src/services/walletService.js tests/walletServiceAtomicity.test.js
git commit -m "feat: add optional session param to applyTransaction for atomic multi-wallet writes"
```

---

### Task 4: Call registry — billing interval handle

**Files:**
- Modify: `backend/src/realtime/callRegistry.js`
- Modify: `backend/tests/callRegistry.test.js`

**Interfaces:**
- Produces: `registerCall` entries now include `billingIntervalHandle: null`; new `setBillingInterval(callId, handle)` setter, parallel to the existing `setTimeoutHandle`.

- [ ] **Step 1: Update the failing test**

In `backend/tests/callRegistry.test.js`, update the import line and the first test, and add two new tests. Replace the whole file with:
```js
import { describe, it, expect, afterEach } from "@jest/globals";
import {
  registerCall,
  getCall,
  removeCall,
  setTimeoutHandle,
  setBillingInterval,
  setStatus,
  isUserBusy,
  findCallByUser,
  clearAll,
} from "../src/realtime/callRegistry.js";

afterEach(() => {
  clearAll();
});

describe("callRegistry", () => {
  it("registers a call with ringing status and no timeout or billing handle", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    expect(getCall("call1")).toEqual({
      callerId: "u1",
      providerId: "u2",
      status: "ringing",
      timeoutHandle: null,
      billingIntervalHandle: null,
    });
  });

  it("returns undefined for an unknown callId", () => {
    expect(getCall("ghost")).toBeUndefined();
  });

  it("removes a call", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    removeCall("call1");
    expect(getCall("call1")).toBeUndefined();
  });

  it("updates the timeout handle on an existing entry", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    setTimeoutHandle("call1", "handle-123");
    expect(getCall("call1").timeoutHandle).toBe("handle-123");
  });

  it("updates the billing interval handle on an existing entry", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    setBillingInterval("call1", "interval-456");
    expect(getCall("call1").billingIntervalHandle).toBe("interval-456");
  });

  it("updates status on an existing entry", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    setStatus("call1", "ongoing");
    expect(getCall("call1").status).toBe("ongoing");
  });

  it("reports a user busy if they are the caller or provider of any active call", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    expect(isUserBusy("u1")).toBe(true);
    expect(isUserBusy("u2")).toBe(true);
    expect(isUserBusy("u3")).toBe(false);
  });

  it("finds a call by participant id", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    const found = findCallByUser("u2");
    expect(found.callId).toBe("call1");
    expect(found.entry.callerId).toBe("u1");
  });

  it("returns undefined from findCallByUser when the user has no active call", () => {
    expect(findCallByUser("ghost")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- callRegistry.test.js`
Expected: FAIL — `Cannot find module` for `setBillingInterval` import, and the first test's `toEqual` would fail on shape mismatch even without that (no `billingIntervalHandle` key yet).

- [ ] **Step 3: Implement**

Modify `backend/src/realtime/callRegistry.js` in full:
```js
const activeCalls = new Map();

export const registerCall = (callId, { callerId, providerId }) => {
  activeCalls.set(callId, {
    callerId: callerId.toString(),
    providerId: providerId.toString(),
    status: "ringing",
    timeoutHandle: null,
    billingIntervalHandle: null,
  });
};

export const getCall = (callId) => activeCalls.get(callId);

export const removeCall = (callId) => {
  activeCalls.delete(callId);
};

export const setTimeoutHandle = (callId, handle) => {
  const entry = activeCalls.get(callId);
  if (entry) entry.timeoutHandle = handle;
};

export const setBillingInterval = (callId, handle) => {
  const entry = activeCalls.get(callId);
  if (entry) entry.billingIntervalHandle = handle;
};

export const setStatus = (callId, status) => {
  const entry = activeCalls.get(callId);
  if (entry) entry.status = status;
};

export const isUserBusy = (userId) => {
  const id = userId.toString();
  for (const entry of activeCalls.values()) {
    if (entry.callerId === id || entry.providerId === id) return true;
  }
  return false;
};

export const findCallByUser = (userId) => {
  const id = userId.toString();
  for (const [callId, entry] of activeCalls.entries()) {
    if (entry.callerId === id || entry.providerId === id) {
      return { callId, entry };
    }
  }
  return undefined;
};

export const clearAll = () => {
  activeCalls.clear();
};
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- callRegistry.test.js`
Expected: PASS (9 tests)

- [ ] **Step 5: Commit**

```bash
git add src/realtime/callRegistry.js tests/callRegistry.test.js
git commit -m "feat: track a billing interval handle per active call"
```

---

### Task 5: Startup reconciliation for stale calls

**Files:**
- Create: `backend/src/services/callReconciliationService.js`
- Create: `backend/tests/callReconciliation.test.js`

**Interfaces:**
- Consumes: `Call` model (Phase 2, extended in Task 2).
- Produces: `reconcileStaleCalls() => Promise<{ missedRinging: number, endedOngoing: number }>`.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/callReconciliation.test.js`:
```js
import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import Call from "../src/models/Call.js";
import { reconcileStaleCalls } from "../src/services/callReconciliationService.js";

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("reconcileStaleCalls", () => {
  it("marks stale ringing calls as missed with endReason server_restart", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
      status: "ringing",
    });

    const result = await reconcileStaleCalls();
    expect(result.missedRinging).toBe(1);

    const updated = await Call.findById(call._id);
    expect(updated.status).toBe("missed");
    expect(updated.endReason).toBe("server_restart");
    expect(updated.endedAt).not.toBeNull();
  });

  it("marks stale ongoing calls as ended with endReason server_restart", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "video",
      ratePerMinuteSnapshot: 10,
      status: "ongoing",
      startedAt: new Date(),
    });

    const result = await reconcileStaleCalls();
    expect(result.endedOngoing).toBe(1);

    const updated = await Call.findById(call._id);
    expect(updated.status).toBe("ended");
    expect(updated.endReason).toBe("server_restart");
  });

  it("leaves terminal-state calls untouched", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
      status: "ended",
      endReason: "ended_by_participant",
      endedAt: new Date(),
    });

    await reconcileStaleCalls();

    const updated = await Call.findById(call._id);
    expect(updated.endReason).toBe("ended_by_participant");
  });

  it("returns zero counts when nothing is stale", async () => {
    const result = await reconcileStaleCalls();
    expect(result).toEqual({ missedRinging: 0, endedOngoing: 0 });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- callReconciliation.test.js`
Expected: FAIL — `Cannot find module '../src/services/callReconciliationService.js'`

- [ ] **Step 3: Implement**

Create `backend/src/services/callReconciliationService.js`:
```js
import Call from "../models/Call.js";

export const reconcileStaleCalls = async () => {
  const now = new Date();

  const ringingResult = await Call.updateMany(
    { status: "ringing" },
    { status: "missed", endReason: "server_restart", endedAt: now }
  );

  const ongoingResult = await Call.updateMany(
    { status: "ongoing" },
    { status: "ended", endReason: "server_restart", endedAt: now }
  );

  return {
    missedRinging: ringingResult.modifiedCount,
    endedOngoing: ongoingResult.modifiedCount,
  };
};
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- callReconciliation.test.js`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add src/services/callReconciliationService.js tests/callReconciliation.test.js
git commit -m "feat: add startup reconciliation for calls stuck ringing/ongoing after a restart"
```

---

### Task 6: Billing tick logic

This is the core deliverable — everything from Tasks 1–4 comes together here.

**Files:**
- Modify: `backend/src/realtime/callHandlers.js`
- Modify: `backend/tests/setup.js`
- Modify: `backend/tests/callSocket.test.js`
- Create: `backend/tests/callBilling.test.js`

**Interfaces:**
- Consumes: `applyTransaction` with `session` (Task 3), `setBillingInterval` (Task 4), `Call.minutesBilled`/`endReason` (Task 2).
- Produces: `call:accept` now starts a per-minute billing interval whenever `ratePerMinuteSnapshot > 0`; every exit path (`call:end`, disconnect, and the tick's own force-end) clears it. New event `call:billing-tick { callId, minutesBilled, callerBalance }` pushed to both participants on every successful tick. `call:ended` payload gains a `reason` field (`"ended_by_participant"` or `"insufficient_balance"`).

- [ ] **Step 1: Add a fast billing tick for tests**

Modify `backend/tests/setup.js` — add one line:
```js
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-do-not-use-in-production";
process.env.RING_TIMEOUT_MS = "200";
process.env.BILLING_TICK_MS = "200";
```

- [ ] **Step 2: Prevent Phase 2's signaling tests from accidentally triggering a billing tick**

`BILLING_TICK_MS=200` now applies globally, but `callSocket.test.js` runs against the *standalone* (non-replica-set) `testDb.js` helper, which can't run the Mongo transactions billing ticks use. Two of its tests reach `ongoing` status with a nonzero rate — change those providers to `ratePerMinute: 0` so no billing interval ever starts for them (a rate of 0 always skips billing, by design). This doesn't weaken those tests — they were never testing billing, only signaling relay and disconnect cleanup.

In `backend/tests/callSocket.test.js`, in the test `"completes the full happy path: initiate -> ring -> accept -> offer/answer/ice -> end"`, change:
```js
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
```
to:
```js
    const provider = await makeUser("service_provider", { ratePerMinute: 0 });
```

And in the test `"cleans up and notifies the peer when the provider disconnects mid-call"`, change the same line the same way.

- [ ] **Step 3: Write the failing tests**

Create `backend/tests/callBilling.test.js`:
```js
import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import http from "node:http";
import { Server } from "socket.io";
import { io as ioClient } from "socket.io-client";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";
import { socketAuthMiddleware } from "../src/realtime/socketAuth.js";
import { registerCallHandlers } from "../src/realtime/callHandlers.js";
import { markOnline, markOffline, clearAll as clearPresence } from "../src/realtime/presence.js";
import { clearAll as clearRegistry } from "../src/realtime/callRegistry.js";
import { registerUser, signToken } from "../src/services/authService.js";
import { applyTransaction } from "../src/services/walletService.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Wallet from "../src/models/Wallet.js";
import Call from "../src/models/Call.js";

let httpServer;
let io;
let port;

const startServer = () =>
  new Promise((resolve) => {
    httpServer = http.createServer();
    io = new Server(httpServer);
    io.use(socketAuthMiddleware);
    io.on("connection", (socket) => {
      markOnline(socket.data.user.id, socket.id);
      registerCallHandlers(io, socket);
      socket.on("disconnect", () => markOffline(socket.data.user.id));
    });
    httpServer.listen(0, () => {
      port = httpServer.address().port;
      resolve();
    });
  });

const stopServer = () =>
  new Promise((resolve) => {
    io.close();
    httpServer.close(() => resolve());
  });

const connectClient = (token) =>
  new Promise((resolve, reject) => {
    const client = ioClient(`http://localhost:${port}`, { auth: { token }, forceNew: true });
    client.on("connect", () => resolve(client));
    client.on("connect_error", reject);
  });

const waitFor = (client, event) =>
  new Promise((resolve) => {
    client.once(event, resolve);
  });

beforeAll(async () => {
  await connectTestReplSet();
  await startServer();
});

afterEach(async () => {
  await clearTestReplSet();
  clearPresence();
  clearRegistry();
});

afterAll(async () => {
  await stopServer();
  await closeTestReplSet();
});

const makeUser = async (role, { ratePerMinute, balance } = {}) => {
  const user = await registerUser({
    email: `${role}-${Math.random().toString(36).slice(2)}@test.com`,
    password: "password123",
    name: role,
    role,
  });
  if (role === "service_provider" && ratePerMinute !== undefined) {
    await ServiceProviderProfile.findOneAndUpdate({ userId: user.id }, { ratePerMinute });
  }
  if (balance) {
    await applyTransaction(user.id, "seed", balance);
  }
  const token = signToken({ id: user.id, role: user.role });
  return { ...user, token };
};

const acceptCall = async (callerClient, providerClient, providerId, callType = "audio") => {
  const ringPromise = waitFor(providerClient, "call:ring");
  callerClient.emit("call:initiate", { providerId, callType });
  const ring = await ringPromise;

  const acceptedCallerPromise = waitFor(callerClient, "call:accepted");
  const acceptedProviderPromise = waitFor(providerClient, "call:accepted");
  providerClient.emit("call:accept", { callId: ring.callId });
  await acceptedCallerPromise;
  await acceptedProviderPromise;

  return ring.callId;
};

describe("call billing", () => {
  it("debits the caller and credits the provider on each tick, pushing call:billing-tick", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    const [callerTick, providerTick] = await Promise.all([
      waitFor(callerClient, "call:billing-tick"),
      waitFor(providerClient, "call:billing-tick"),
    ]);

    expect(callerTick).toEqual({ callId, minutesBilled: 1, callerBalance: 990 });
    expect(providerTick).toEqual({ callId, minutesBilled: 1, callerBalance: 990 });

    const callerWallet = await Wallet.findOne({ userId: caller.id });
    const providerWallet = await Wallet.findOne({ userId: provider.id });
    expect(callerWallet.balance).toBe(990);
    expect(providerWallet.balance).toBe(10);

    const call = await Call.findById(callId);
    expect(call.minutesBilled).toBe(1);

    callerClient.emit("call:end", { callId });
    callerClient.close();
    providerClient.close();
  });

  it("accumulates minutesBilled across multiple ticks", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    await waitFor(callerClient, "call:billing-tick");
    const secondTick = await waitFor(callerClient, "call:billing-tick");
    expect(secondTick.minutesBilled).toBe(2);

    callerClient.emit("call:end", { callId });
    callerClient.close();
    providerClient.close();
  });

  it("force-ends the call with reason insufficient_balance when a tick can't be afforded", async () => {
    const caller = await makeUser("user", { balance: 10 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    await waitFor(callerClient, "call:billing-tick");

    const ended = await waitFor(callerClient, "call:ended");
    expect(ended.reason).toBe("insufficient_balance");

    const call = await Call.findById(callId);
    expect(call.status).toBe("ended");
    expect(call.endReason).toBe("insufficient_balance");

    callerClient.close();
    providerClient.close();
  });

  it("never bills the trailing partial minute", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    await waitFor(callerClient, "call:billing-tick");

    const endedPromise = waitFor(providerClient, "call:ended");
    callerClient.emit("call:end", { callId });
    await endedPromise;

    const callerWallet = await Wallet.findOne({ userId: caller.id });
    expect(callerWallet.balance).toBe(990);

    const call = await Call.findById(callId);
    expect(call.minutesBilled).toBe(1);

    callerClient.close();
    providerClient.close();
  });

  it("never starts billing for a free call (ratePerMinuteSnapshot 0)", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 0 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    let tickFired = false;
    callerClient.once("call:billing-tick", () => {
      tickFired = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(tickFired).toBe(false);

    callerClient.emit("call:end", { callId });
    callerClient.close();
    providerClient.close();
  });
});
```

- [ ] **Step 4: Run tests to verify they fail**

Run: `npm test -- callBilling.test.js`
Expected: FAIL — no `call:billing-tick` event is ever emitted, so the `waitFor` promises never resolve and the tests time out.

- [ ] **Step 5: Implement the billing tick in callHandlers.js**

Modify `backend/src/realtime/callHandlers.js` in full:
```js
import mongoose from "mongoose";
import Call from "../models/Call.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Wallet from "../models/Wallet.js";
import User from "../models/User.js";
import { isOnline, getSocketId } from "./presence.js";
import {
  registerCall,
  getCall,
  removeCall,
  setTimeoutHandle,
  setBillingInterval,
  setStatus,
  isUserBusy,
  findCallByUser,
} from "./callRegistry.js";
import { applyTransaction } from "../services/walletService.js";
import { AppError } from "../utils/AppError.js";
import appLogger from "../utils/appLogger.js";

const RING_TIMEOUT_MS = Number(process.env.RING_TIMEOUT_MS) || 30_000;
const BILLING_TICK_MS = Number(process.env.BILLING_TICK_MS) || 60_000;

const emitError = (socket, code, message) => {
  socket.emit("call:error", { code, message });
};

const endCall = async (io, callId, entry, reason) => {
  clearTimeout(entry.timeoutHandle);
  clearInterval(entry.billingIntervalHandle);
  await Call.findByIdAndUpdate(callId, { status: "ended", endReason: reason, endedAt: new Date() });
  io.to(getSocketId(entry.callerId)).emit("call:ended", { callId, reason });
  io.to(getSocketId(entry.providerId)).emit("call:ended", { callId, reason });
  removeCall(callId);
};

const billOneMinute = async (io, callId, callerId, providerId, rate) => {
  const entry = getCall(callId);
  if (!entry || entry.status !== "ongoing") return;

  const session = await mongoose.startSession();
  let insufficientBalance = false;

  try {
    await session.withTransaction(async () => {
      await applyTransaction(callerId, "call_debit", -rate, callId, session);
      await applyTransaction(providerId, "call_credit", rate, callId, session);
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 422) {
      insufficientBalance = true;
    } else {
      await session.endSession();
      appLogger.error("Billing tick failed", "BILLING", err);
      return;
    }
  }

  await session.endSession();

  if (insufficientBalance) {
    return endCall(io, callId, entry, "insufficient_balance");
  }

  const call = await Call.findByIdAndUpdate(
    callId,
    { $inc: { minutesBilled: 1 } },
    { returnDocument: "after" }
  );
  const wallet = await Wallet.findOne({ userId: callerId });

  const tickPayload = { callId, minutesBilled: call.minutesBilled, callerBalance: wallet.balance };
  io.to(getSocketId(callerId)).emit("call:billing-tick", tickPayload);
  io.to(getSocketId(providerId)).emit("call:billing-tick", tickPayload);
};

export const registerCallHandlers = (io, socket) => {
  const userId = socket.data.user.id;

  socket.on("call:initiate", async ({ providerId, callType }) => {
    if (!providerId || !["audio", "video"].includes(callType)) {
      return emitError(socket, "invalid_payload", "providerId and a valid callType are required");
    }
    if (providerId === userId) {
      return emitError(socket, "invalid_payload", "cannot call yourself");
    }

    const provider = await User.findById(providerId);
    if (!provider || provider.role !== "service_provider") {
      return emitError(socket, "not_found", "provider not found");
    }

    if (!isOnline(providerId)) {
      return emitError(socket, "provider_offline", "provider is not online");
    }

    if (isUserBusy(userId) || isUserBusy(providerId)) {
      return emitError(socket, "busy", "a participant is already in a call");
    }

    const profile = await ServiceProviderProfile.findOne({ userId: providerId });
    const ratePerMinuteSnapshot = profile ? profile.ratePerMinute : 0;

    const wallet = await Wallet.findOne({ userId });
    const balance = wallet ? wallet.balance : 0;
    if (balance < ratePerMinuteSnapshot) {
      return emitError(
        socket,
        "insufficient_balance",
        "wallet balance cannot cover one minute at this rate"
      );
    }

    const caller = await User.findById(userId);

    const call = await Call.create({
      callerId: userId,
      providerId,
      callType,
      ratePerMinuteSnapshot,
    });
    const callId = call._id.toString();

    registerCall(callId, { callerId: userId, providerId });

    io.to(getSocketId(providerId)).emit("call:ring", {
      callId,
      callerId: userId,
      callerName: caller ? caller.name : "Unknown",
      callType,
    });

    const timeoutHandle = setTimeout(async () => {
      const entry = getCall(callId);
      if (!entry || entry.status !== "ringing") return;
      await Call.findByIdAndUpdate(callId, { status: "missed" });
      io.to(getSocketId(entry.callerId)).emit("call:missed", { callId });
      removeCall(callId);
    }, RING_TIMEOUT_MS);
    setTimeoutHandle(callId, timeoutHandle);

    socket.emit("call:initiated", { callId });
  });

  socket.on("call:accept", async ({ callId }) => {
    const entry = getCall(callId);
    if (!entry || entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not the provider for this call");
    }

    clearTimeout(entry.timeoutHandle);
    setStatus(callId, "ongoing");
    const call = await Call.findByIdAndUpdate(
      callId,
      { status: "ongoing", startedAt: new Date() },
      { returnDocument: "after" }
    );

    io.to(getSocketId(entry.callerId)).emit("call:accepted", { callId });
    io.to(getSocketId(entry.providerId)).emit("call:accepted", { callId });

    if (call.ratePerMinuteSnapshot > 0) {
      const handle = setInterval(
        () => billOneMinute(io, callId, entry.callerId, entry.providerId, call.ratePerMinuteSnapshot),
        BILLING_TICK_MS
      );
      setBillingInterval(callId, handle);
    }
  });

  socket.on("call:reject", async ({ callId }) => {
    const entry = getCall(callId);
    if (!entry || entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not the provider for this call");
    }

    clearTimeout(entry.timeoutHandle);
    await Call.findByIdAndUpdate(callId, { status: "rejected" });
    io.to(getSocketId(entry.callerId)).emit("call:rejected", { callId });
    removeCall(callId);
  });

  const relay = (eventName) => async ({ callId, payload }) => {
    const entry = getCall(callId);
    if (!entry) {
      return emitError(socket, "not_found", "call not found");
    }
    if (entry.callerId !== userId && entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not a participant of this call");
    }
    const otherUserId = entry.callerId === userId ? entry.providerId : entry.callerId;
    io.to(getSocketId(otherUserId)).emit(eventName, { callId, payload });
  };

  socket.on("call:offer", relay("call:offer"));
  socket.on("call:answer", relay("call:answer"));
  socket.on("call:ice-candidate", relay("call:ice-candidate"));

  socket.on("call:end", async ({ callId }) => {
    const entry = getCall(callId);
    if (!entry) {
      return emitError(socket, "not_found", "call not found");
    }
    if (entry.callerId !== userId && entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not a participant of this call");
    }

    await endCall(io, callId, entry, "ended_by_participant");
  });

  socket.on("disconnect", async () => {
    const found = findCallByUser(userId);
    if (!found) return;

    const { callId, entry } = found;

    if (entry.status === "ringing") {
      clearTimeout(entry.timeoutHandle);
      const isCaller = entry.callerId === userId;
      const otherUserId = isCaller ? entry.providerId : entry.callerId;
      await Call.findByIdAndUpdate(callId, { status: isCaller ? "cancelled" : "missed" });
      io.to(getSocketId(otherUserId)).emit(isCaller ? "call:cancelled" : "call:missed", { callId });
      removeCall(callId);
    } else {
      await endCall(io, callId, entry, "ended_by_participant");
    }
  });
};
```

Note the two behavior-preserving refactors folded in here: a shared `endCall` helper (used by `call:end` and the ongoing-disconnect branch, and by the billing tick's force-end) so the "clear timers, update DB, notify both sides, remove from registry" sequence exists in exactly one place; and `call:accept` now returns the updated `Call` doc via `returnDocument: "after"` so it can read `ratePerMinuteSnapshot` without a second query.

- [ ] **Step 6: Run the new billing tests to verify they pass**

Run: `npm test -- callBilling.test.js`
Expected: PASS (5 tests)

- [ ] **Step 7: Run the Phase 2 signaling tests to confirm no regression**

Run: `npm test -- callSocket.test.js`
Expected: PASS (12 tests, unchanged)

- [ ] **Step 8: Run the full suite**

Run: `npm test`
Expected: all suites pass.

- [ ] **Step 9: Commit**

```bash
git add src/realtime/callHandlers.js tests/setup.js tests/callSocket.test.js tests/callBilling.test.js
git commit -m "feat: bill an ongoing call once per completed minute, atomically, with live push updates"
```

---

### Task 7: Wire reconciliation into server startup

**Files:**
- Modify: `backend/src/index.js`

**Interfaces:**
- Consumes: `reconcileStaleCalls` (Task 5).

- [ ] **Step 1: Call it once after connecting to the database**

Modify `backend/src/index.js`:
```js
import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import http from "node:http";
import swaggerUi from "swagger-ui-express";

import swaggerSpec from "./config/swagger.js";
import { loadSecrets } from "./config/secrets.js";
import { connectDB } from "./config/database.js";
import appLogger from "./utils/appLogger.js";
import { asciiLogger } from "./utils/asciiLogger.js";
import apiRoutes from "./routes/index.js";
import seedRoutes from "./routes/seed.route.js";
import { initRealtime } from "./realtime/index.js";
import { reconcileStaleCalls } from "./services/callReconciliationService.js";

const startServer = async () => {
  // Load environment variables from .env file
  dotenv.config();

  // Load secrets from AWS Secrets Manager if in production
  await loadSecrets();

  // Display the ASCII banner
  await asciiLogger();

  const app = express();
  const PORT = process.env.PORT || 3000;

  // --- Middlewares ---
  app.use(cors());
  app.use(express.json());

  // --- API Documentation ---
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

  // --- API Routes ---
  app.use("/api", apiRoutes);

  // --- Dev-only seed tooling ---
  if (process.env.NODE_ENV !== "production") {
    app.use("/api/seed", seedRoutes);
  }

  // --- Root Endpoint ---
  app.get("/", (req, res) => {
    res.json({ message: `Welcome to the backend API! ✨` });
  });

  // --- Global Error Handler ---
  app.use((err, req, res, next) => {
    appLogger.error('Unhandled Error', 'SERVER', err);
    res.status(err.status || 500).json({
      error: {
        message: err.message || "Internal Server Error",
        ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
      },
    });
  });

  const httpServer = http.createServer(app);
  initRealtime(httpServer);

  // --- Connect DB, Reconcile Stale State, and Start Server ---
  try {
    await connectDB();

    const { missedRinging, endedOngoing } = await reconcileStaleCalls();
    if (missedRinging || endedOngoing) {
      appLogger.info(
        `Reconciled stale calls on startup: ${missedRinging} marked missed, ${endedOngoing} marked ended`,
        'SERVER'
      );
    }

    httpServer.listen(PORT, () => {
      appLogger.info(`Server listening on http://localhost:${PORT}`, 'SERVER');
      appLogger.info(`API documentation available at http://localhost:${PORT}/api-docs`, 'SERVER');
    });
  } catch (err) {
    appLogger.error("Failed to start server", 'SERVER', err);
    process.exit(1);
  }
};

startServer();
```

- [ ] **Step 2: Manually verify**

This requires a replica-set-capable `MONGO_URI` (a standalone `mongodb-memory-server` instance, as used for earlier manual verification in this project, does **not** support transactions — billing ticks will log an error and skip rather than crash, per the design, but won't actually bill). Use `MongoMemoryReplSet` instead for this manual check:

```bash
cd backend
node -e "
const { MongoMemoryReplSet } = require('mongodb-memory-server');
(async () => {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  console.log('MONGO_URI=' + rs.getUri());
})();
"
```

Copy the printed URI, then in another terminal:
```bash
MONGO_URI="<paste-uri-here>/fidha_manual_verify" JWT_SECRET="manual-verify-secret" npm run dev
```

Confirm the usual startup log lines appear, with no "Reconciled stale calls" line (nothing stale on a fresh DB). Then seed a user and a provider with a rate, register/log in both, connect two sockets, run through `call:initiate` → `call:accept`, and confirm a `call:billing-tick` arrives after `BILLING_TICK_MS` (60s by default outside tests — temporarily export `BILLING_TICK_MS=5000` before `npm run dev` to check this in under a minute) with the caller's wallet balance decreasing and the provider's increasing to match.

- [ ] **Step 3: Commit**

```bash
git add src/index.js
git commit -m "feat: reconcile stale ringing/ongoing calls on server startup"
```

---

## Final check

- [ ] Run the full suite: `cd backend && npm test` (expect all suites passing, including the new callReconciliation, walletServiceAtomicity, and callBilling suites alongside every earlier phase's).
- [ ] From the repo root: `git push`.
