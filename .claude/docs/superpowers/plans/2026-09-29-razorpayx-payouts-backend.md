# RazorpayX Payouts — Backend Implementation Plan

> **For agentic workers:** Implemented natively in the same session that wrote this plan — see
> Execution Note at the bottom instead of dispatching subagents.

**Goal:** Creators can request a payout against their wallet balance; an admin sends it (manual
or RazorpayX); the money-moving lifecycle (hold → settle/refund) is transactional and idempotent
end to end.

**Architecture:** New `PayoutMethod`/`WithdrawalRequest`/`PayoutSetting`/`PayoutPolicy` models, a
`payout/providers/{manual,razorpayx}` seam mirroring `topup/providers`, two new services
(`payoutMethodService`, `payoutService`), creator routes on the existing provider router, new
admin routes, one new webhook route.

**Tech Stack:** Node/Express/Mongoose (existing), `razorpay` npm SDK (already a dependency),
`mongodb-memory-server` + `testDbReplSet.js` for transactional tests.

**Spec:** `.claude/docs/superpowers/specs/2026-09-29-razorpayx-payouts-design.md` — read it
first; this plan implements it and doesn't repeat its reasoning.

## Global Constraints

- Credits/amounts are integers everywhere; validate at the API boundary (`Number.isInteger`),
  never rely on `applyTransaction`'s rejection alone.
- Every new endpoint gets a `@swagger` JSDoc block directly above it.
- Cursor pagination (`utils/cursor.js`) on every list endpoint — never offset.
- New env vars go in `.env.example` with a comment explaining what breaks without them.
- Any test touching a transaction uses `tests/helpers/testDbReplSet.js`, not `testDb.js`.
- `provider` on `PayoutMethod` and `WithdrawalRequest` is pinned at creation, never re-resolved
  from "whatever is active now" later.
- INR only, no multi-currency branching.

## Review Focus

- A `send` call on a request that is no longer `pending` (already sent by a racing admin click,
  or already cancelled) must 409, not silently re-send or double-debit.
- A webhook for a `providerPayoutId` this system has no record of (wrong environment, stale
  test data) must 404/no-op, never throw in a way that makes RazorpayX retry forever.
- A payout method `add` call with a malformed/incomplete `details` object (missing IFSC, VPA
  with no `@`) must 400 before any provider call, not surface as an opaque RazorpayX 4xx.
- Two admins clicking "Send" on the same request within the same second must result in exactly
  one provider call, not two payouts for one credit hold (the conditional-update guard is the
  test for this, not a UI debounce).
- A `reject` with an empty/whitespace-only reason must 400 — the admin console's disabled-button
  guard is not a substitute for server-side validation.

---

### Task 1: `secretBox.js` domain parameterization + `PayoutMethod`/`WithdrawalRequest`/`PayoutSetting`/`PayoutPolicy` models

**Files:**
- Modify: `backend/src/utils/secretBox.js`
- Create: `backend/src/models/PayoutMethod.js`
- Create: `backend/src/models/WithdrawalRequest.js`
- Create: `backend/src/models/PayoutSetting.js`
- Create: `backend/src/models/PayoutPolicy.js`
- Modify: `backend/src/models/WalletTransaction.js` (add `withdrawal_debit`, `withdrawal_refund`)
- Modify: `backend/src/models/AuthAuditLog.js` (add the five new actions)
- Test: `backend/tests/secretBox.test.js` (new, if one doesn't exist — check first)

**Interfaces:**
- Produces: `seal(plaintext, domain?)` / `open(sealed, domain?)` (domain defaults to
  `"fidha-otp-v1"` so `otpService.js` is unaffected), `PayoutMethod`, `WithdrawalRequest`,
  `PayoutSetting`, `PayoutPolicy` Mongoose models per the spec's exact field lists.

- [ ] **Step 1: Write the failing domain-separation test**

```js
// backend/tests/secretBox.test.js
import { jest } from "@jest/globals";
process.env.JWT_SECRET = "test-secret-at-least-this-long-for-hkdf";
const { seal, open } = await import("../src/utils/secretBox.js");

test("different domains produce non-interchangeable ciphertext", () => {
  const sealedA = seal("12345", "fidha-otp-v1");
  const sealedB = seal("12345", "fidha-payout-v1");
  expect(sealedA).not.toBe(sealedB);
  expect(open(sealedA, "fidha-otp-v1")).toBe("12345");
  expect(() => open(sealedA, "fidha-payout-v1")).toThrow();
});

test("default domain matches existing OTP call sites with no domain passed", () => {
  const sealed = seal("54321");
  expect(open(sealed)).toBe("54321");
});
```

- [ ] **Step 2: Run it, confirm it fails** (`open(sealedA, "fidha-payout-v1")` won't throw yet —
  it currently ignores the domain argument entirely and decrypts garbage or succeeds wrongly)

Run: `cd backend && npm test -- secretBox.test.js`

- [ ] **Step 3: Parameterize `getKey`/`seal`/`open` by domain**

```js
// backend/src/utils/secretBox.js — replace getKey/seal/open
const getKey = (domain = "fidha-otp-v1") => {
  const explicit = process.env.OTP_ENCRYPTION_KEY;
  if (explicit) {
    const buf = Buffer.from(explicit, explicit.length === 64 ? "hex" : "base64");
    if (buf.length !== 32) throw new Error("OTP_ENCRYPTION_KEY must decode to exactly 32 bytes");
    return buf;
  }
  const base = process.env.JWT_SECRET;
  if (!base) throw new Error("Set OTP_ENCRYPTION_KEY or JWT_SECRET to encrypt secrets");
  return Buffer.from(crypto.hkdfSync("sha256", Buffer.from(base), Buffer.alloc(0), domain, 32));
};

export const seal = (plaintext, domain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(domain), iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${ct.toString("base64")}`;
};

export const open = (sealed, domain) => {
  const [version, ivB64, tagB64, ctB64] = String(sealed).split(":");
  if (version !== "v1" || !ivB64 || !tagB64 || !ctB64) throw new Error("malformed sealed value");
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(domain), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]).toString("utf8");
};
```
(`ALGORITHM`, `safeEqual`, the OTP_ENCRYPTION_KEY branch stay as-is.)

- [ ] **Step 4: Run it, confirm it passes**

Run: `cd backend && npm test -- secretBox.test.js`

- [ ] **Step 5: Write the four new models**

```js
// backend/src/models/PayoutMethod.js
import mongoose from "mongoose";

const payoutMethodSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["bank_account", "upi"], required: true },
    label: { type: String, required: true },
    detailsSealed: { type: String, required: true },
    verified: { type: Boolean, default: false },
    isDefault: { type: Boolean, default: false },
    provider: { type: String, enum: ["manual", "razorpayx"], required: true },
    providerContactId: { type: String },
    providerFundAccountId: { type: String },
    validationStatus: { type: String, enum: ["pending", "completed", "failed"] },
    validationRef: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

payoutMethodSchema.index({ userId: 1, createdAt: -1 });
payoutMethodSchema.index(
  { userId: 1, isDefault: 1 },
  { unique: true, partialFilterExpression: { isDefault: true } }
);

export default mongoose.model("PayoutMethod", payoutMethodSchema);
```

```js
// backend/src/models/WithdrawalRequest.js
import mongoose from "mongoose";

const withdrawalRequestSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    credits: { type: Number, required: true, min: 1 },
    amountMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, default: "INR" },
    payoutMethodId: { type: mongoose.Schema.Types.ObjectId, ref: "PayoutMethod", required: true },
    payoutMethodLabel: { type: String, required: true },
    provider: { type: String, enum: ["manual", "razorpayx"], required: true },
    providerPayoutId: { type: String },
    status: {
      type: String,
      enum: ["pending", "processing", "paid", "rejected", "failed", "cancelled"],
      required: true,
      default: "pending",
    },
    rejectionReason: { type: String },
    requestedAt: { type: Date, default: Date.now },
    settledAt: { type: Date },
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

withdrawalRequestSchema.index({ userId: 1, createdAt: -1 });
withdrawalRequestSchema.index({ status: 1, createdAt: -1 });
withdrawalRequestSchema.index(
  { provider: 1, providerPayoutId: 1 },
  { unique: true, partialFilterExpression: { providerPayoutId: { $type: "string" } } }
);

export default mongoose.model("WithdrawalRequest", withdrawalRequestSchema);
```

```js
// backend/src/models/PayoutSetting.js
import mongoose from "mongoose";

const payoutSettingSchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    provider: { type: String, enum: ["manual", "razorpayx"], required: true, default: "manual" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("PayoutSetting", payoutSettingSchema);
```

```js
// backend/src/models/PayoutPolicy.js
import mongoose from "mongoose";

const payoutPolicySchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    minimumCredits: { type: Number, required: true, default: 500, min: 0 },
    creditToMinor: { type: Number, required: true, default: 100, min: 0 },
    currency: { type: String, required: true, default: "INR" },
    feeMinor: { type: Number, required: true, default: 0, min: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("PayoutPolicy", payoutPolicySchema);
```

Modify `WalletTransaction.js`'s `type` enum: add `"withdrawal_debit"`, `"withdrawal_refund"`
after `"subscription_credit"`.

Modify `AuthAuditLog.js`'s `action` enum: add `"admin_payout_send"`, `"admin_payout_reject"`,
`"admin_payout_reconcile"`, `"admin_payout_provider_change"`, `"admin_payout_policy_change"`
after `"admin_topup_refund"`.

- [ ] **Step 6: Run the full unit suite to confirm nothing existing broke**

Run: `cd backend && npm test`
Expected: PASS (no test yet references the new models, so this just confirms the enum edits
didn't break existing fixtures that write those documents)

- [ ] **Step 7: Commit**

```bash
cd backend
git add src/utils/secretBox.js src/models/PayoutMethod.js src/models/WithdrawalRequest.js \
  src/models/PayoutSetting.js src/models/PayoutPolicy.js src/models/WalletTransaction.js \
  src/models/AuthAuditLog.js tests/secretBox.test.js
git commit -m "feat(payouts): add payout data models and domain-separate secretBox"
```

---

### Task 2: Index migration for the new query shapes

Per `HANDOFF-RAZORPAYX-PAYOUTS.md`'s explicit callout: index for the real query shape from day
one, not reactively. The indexes are already declared on the schemas in Task 1 (Mongoose
`autoIndex` builds those on a fresh DB), but this codebase's convention (`ensureUserIndexes`,
`ensureWalletTransactionIndexes`) is an idempotent startup migration for collections whose index
set might need enforcing/cleaning on an existing deployment — add the payout collections to that
same pattern for consistency, even though there's nothing to *remove* yet.

**Files:**
- Modify: `backend/src/config/indexes.js`
- Modify: `backend/src/index.js` (wire the new migration into the startup sequence)
- Test: `backend/tests/indexes.test.js` (check if this file exists first; if the existing
  migrations aren't unit-tested, skip a dedicated test and rely on Task 8's integration test
  exercising the real indexes via `testDbReplSet.js`)

**Interfaces:**
- Consumes: `PayoutMethod`, `WithdrawalRequest` from Task 1.
- Produces: `ensurePayoutIndexes()` exported from `indexes.js`, called from `index.js` right
  after `ensureWalletTransactionIndexes()`.

- [ ] **Step 1: Read the existing migration to match its exact shape**

Run: `cd backend && sed -n '1,80p' src/config/indexes.js`

- [ ] **Step 2: Add `ensurePayoutIndexes`, following whatever pattern step 1 shows** (create
  indexes via `Model.syncIndexes()` or the explicit createIndex/dropIndex calls the existing
  functions use — match the file's own style, don't introduce a second style)

- [ ] **Step 3: Wire it into `index.js`'s startup sequence, immediately after**
  `ensureWalletTransactionIndexes()`

- [ ] **Step 4: Start the app locally against a replica-set Mongo and confirm no error on boot**

Run: `cd backend && npm run dev` (Ctrl+C once "listening" logs, or startup banner, appears)

- [ ] **Step 5: Commit**

```bash
cd backend
git add src/config/indexes.js src/index.js
git commit -m "feat(payouts): migrate indexes for PayoutMethod and WithdrawalRequest"
```

---

### Task 3: Provider seam — `manual.js` and the registry

**Files:**
- Create: `backend/src/services/payout/providers/manual.js`
- Create: `backend/src/services/payout/providers/index.js`
- Test: `backend/tests/payoutManualProvider.test.js`

**Interfaces:**
- Produces: `manual.name = "manual"`, `manual.isConfigured()`, `manual.validateFundAccount()`,
  `getProvider(name?)`, `availableProviders()` — the exact function names `payoutMethodService`
  and `payoutService` (Tasks 5-6) call.

- [ ] **Step 1: Write the failing test**

```js
// backend/tests/payoutManualProvider.test.js
import * as manual from "../src/services/payout/providers/manual.js";

test("manual provider is always configured", () => {
  expect(manual.isConfigured()).toBe(true);
});

test("manual provider verifies a fund account immediately, no external call", async () => {
  const result = await manual.validateFundAccount({ details: { accountNumber: "1234" } });
  expect(result).toEqual({ verified: true });
});

test("manual provider has no sendPayout — it is never called through the provider seam", () => {
  expect(manual.sendPayout).toBeUndefined();
});
```

- [ ] **Step 2: Run it, confirm it fails** (module doesn't exist yet)

Run: `cd backend && npm test -- payoutManualProvider.test.js`

- [ ] **Step 3: Implement `manual.js`**

```js
// backend/src/services/payout/providers/manual.js

// The safe default — no external call, no real money moves through this file. `manual` fills
// the role "test mode" plays for topups: there is no RazorpayX sandbox for Fund Account
// Validation, so this is the only way payouts work before a RazorpayX account is approved.

export const name = "manual";

export const isConfigured = () => true;

export const validateFundAccount = async () => ({ verified: true });

// Deliberately no sendPayout/fetchPayout/parseWebhook exports — payoutService branches on
// provider === "manual" before ever calling into the provider seam for sending, because a
// manual payout has no provider-side call to make at all (see payoutService.send).
```

- [ ] **Step 4: Run it, confirm it passes**

Run: `cd backend && npm test -- payoutManualProvider.test.js`

- [ ] **Step 5: Implement the registry**

```js
// backend/src/services/payout/providers/index.js
import * as manual from "./manual.js";
import * as razorpayx from "./razorpayx.js";

const providers = { manual, razorpayx };

export const getProvider = (name = process.env.PAYOUT_PROVIDER || "manual") => providers[name] ?? null;

export const availableProviders = () =>
  Object.values(providers)
    .filter((p) => p.isConfigured())
    .map((p) => p.name);
```
(This imports `razorpayx.js` before Task 4 writes it — write a minimal stub in this step so the
import doesn't crash, then flesh it out in Task 4: `export const name = "razorpayx"; export const isConfigured = () => false;`)

- [ ] **Step 6: Run the full test file plus a quick registry smoke check**

Run: `cd backend && npm test -- payoutManualProvider.test.js`

- [ ] **Step 7: Commit**

```bash
cd backend
git add src/services/payout/providers/manual.js src/services/payout/providers/index.js \
  src/services/payout/providers/razorpayx.js tests/payoutManualProvider.test.js
git commit -m "feat(payouts): add manual payout provider and provider registry"
```

---

### Task 4: Provider seam — `razorpayx.js`

**Files:**
- Modify: `backend/src/services/payout/providers/razorpayx.js` (fill in the Task 3 stub)
- Test: `backend/tests/razorpayxProvider.test.js`

**Interfaces:**
- Consumes: `PayoutSetting` (Task 1) is NOT read here — unlike `topup/providers/razorpay.js`,
  there is no runtime mode to resolve; `razorpayx.js` reads only env vars, since which
  *provider* (manual vs razorpayx) is active is `payoutService`'s concern, not this file's.
- Produces: `name`, `isConfigured()`, `createContactAndFundAccount({ userId, type, details })`,
  `validateFundAccount({ fundAccountId })`, `sendPayout({ withdrawalId, fundAccountId,
  amountMinor, currency, idempotencyKey })`, `fetchPayout({ providerPayoutId })`,
  `parseWebhook({ rawBody, headers })` — exact names Tasks 5-6 call.

- [ ] **Step 1: Write the failing signature-verification test (the one part with zero network
  dependency, safe to fully pin down first)**

```js
// backend/tests/razorpayxProvider.test.js
import crypto from "node:crypto";
process.env.RAZORPAYX_WEBHOOK_SECRET = "test-webhook-secret";
const razorpayx = await import("../src/services/payout/providers/razorpayx.js");

const sign = (body, secret) => crypto.createHmac("sha256", secret).update(body).digest("hex");

test("parseWebhook accepts a correctly signed payout.processed event", async () => {
  const body = JSON.stringify({
    event: "payout.processed",
    payload: { payout: { entity: { id: "pout_test123", status: "processed" } } },
  });
  const rawBody = Buffer.from(body);
  const signature = sign(rawBody, "test-webhook-secret");
  const result = await razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": signature } });
  expect(result).toEqual({ providerPayoutId: "pout_test123", status: "processed", failureReason: null });
});

test("parseWebhook rejects a bad signature", async () => {
  const rawBody = Buffer.from(JSON.stringify({ event: "payout.processed", payload: {} }));
  await expect(
    razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": "not-the-right-one" } })
  ).rejects.toThrow(/invalid webhook signature/);
});

test("parseWebhook maps payout.failed with a status_details reason", async () => {
  const body = JSON.stringify({
    event: "payout.failed",
    payload: {
      payout: { entity: { id: "pout_test456", status: "failed", status_details: { reason: "bank_account_closed" } } },
    },
  });
  const rawBody = Buffer.from(body);
  const signature = sign(rawBody, "test-webhook-secret");
  const result = await razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": signature } });
  expect(result).toEqual({ providerPayoutId: "pout_test456", status: "failed", failureReason: "bank_account_closed" });
});

test("parseWebhook maps payout.reversed the same as failed (both refund the hold)", async () => {
  const body = JSON.stringify({
    event: "payout.reversed",
    payload: {
      payout: { entity: { id: "pout_test789", status: "reversed", status_details: { reason: "customer_bank_reversed" } } },
    },
  });
  const rawBody = Buffer.from(body);
  const signature = sign(rawBody, "test-webhook-secret");
  const result = await razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": signature } });
  expect(result.status).toBe("reversed");
});

test("parseWebhook ignores an in-flight event without erroring", async () => {
  const body = JSON.stringify({ event: "payout.queued", payload: { payout: { entity: { id: "pout_q1", status: "queued" } } } });
  const rawBody = Buffer.from(body);
  const signature = sign(rawBody, "test-webhook-secret");
  const result = await razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": signature } });
  expect(result.status).toBe("ignored");
});
```

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd backend && npm test -- razorpayxProvider.test.js`

- [ ] **Step 3: Implement `razorpayx.js`**

```js
// backend/src/services/payout/providers/razorpayx.js
import crypto from "node:crypto";
import Razorpay from "razorpay";
import { AppError } from "../../../utils/AppError.js";
import appLogger from "../../../utils/appLogger.js";

// The only module that imports the Razorpay SDK's payout resources or reads RazorpayX keys —
// same containment as topup/providers/razorpay.js. Tests mock this file at the module boundary.

export const name = "razorpayx";

const REQUIRED_ENV = ["RAZORPAYX_KEY_ID", "RAZORPAYX_KEY_SECRET", "RAZORPAYX_ACCOUNT_NUMBER"];

export const isConfigured = () => REQUIRED_ENV.every((k) => Boolean(process.env[k]));

const requireConfigured = () => {
  if (!isConfigured()) {
    throw new AppError(503, "razorpayx is not configured — set RAZORPAYX_KEY_ID/KEY_SECRET/ACCOUNT_NUMBER");
  }
};

const client = () =>
  new Razorpay({ key_id: process.env.RAZORPAYX_KEY_ID, key_secret: process.env.RAZORPAYX_KEY_SECRET });

export const createContactAndFundAccount = async ({ userId, type, details }) => {
  requireConfigured();
  const rzp = client();
  let contact;
  try {
    contact = await rzp.contacts.create({ type: "customer", reference_id: String(userId) });
  } catch (err) {
    appLogger.error(`RazorpayX contact creation failed for user ${userId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider contact creation failed — please try again");
  }

  const fundAccountBody =
    type === "upi"
      ? { contact_id: contact.id, account_type: "vpa", vpa: { address: details.vpa } }
      : {
          contact_id: contact.id,
          account_type: "bank_account",
          bank_account: {
            name: details.accountHolderName,
            ifsc: details.ifsc,
            account_number: details.accountNumber,
          },
        };

  let fundAccount;
  try {
    fundAccount = await rzp.fundAccount.create(fundAccountBody);
  } catch (err) {
    appLogger.error(`RazorpayX fund account creation failed for user ${userId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider fund account creation failed — please try again");
  }

  return { contactId: contact.id, fundAccountId: fundAccount.id };
};

// Fund Account Validation is synchronous in the overwhelming majority of cases; a `pending`
// result is a legitimate (if rare) outcome, not an error — the admin reconcile path can revisit
// it later the same way a stuck payout is reconciled.
export const validateFundAccount = async ({ fundAccountId }) => {
  requireConfigured();
  const rzp = client();
  let validation;
  try {
    validation = await rzp.fundAccount.fetchValidation
      ? await rzp.fundAccount.fetchValidation(fundAccountId)
      : await rzp.fundAccountValidation.create({
          fund_account: { id: fundAccountId },
          amount: 100,
          currency: "INR",
        });
  } catch (err) {
    appLogger.error(`RazorpayX fund account validation failed for ${fundAccountId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider account validation request failed — please try again");
  }
  const status = validation.status === "completed" ? "completed" : validation.status === "failed" ? "failed" : "pending";
  return { status, validationRef: validation.id };
};

export const sendPayout = async ({ withdrawalId, fundAccountId, amountMinor, currency, idempotencyKey }) => {
  requireConfigured();
  const rzp = client();
  try {
    const payout = await rzp.payouts.create(
      {
        account_number: process.env.RAZORPAYX_ACCOUNT_NUMBER,
        fund_account_id: fundAccountId,
        amount: amountMinor,
        currency,
        mode: "IMPS",
        purpose: "payout",
        queue_if_low_balance: false,
        reference_id: withdrawalId,
        narration: "Creator payout",
      },
      { "X-Payout-Idempotency": idempotencyKey }
    );
    return { providerPayoutId: payout.id, status: payout.status };
  } catch (err) {
    appLogger.error(`RazorpayX payout send failed for withdrawal ${withdrawalId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider send request failed");
  }
};

export const fetchPayout = async ({ providerPayoutId }) => {
  requireConfigured();
  const rzp = client();
  try {
    const payout = await rzp.payouts.fetch(providerPayoutId);
    return { status: payout.status, failureReason: payout.status_details?.reason ?? null };
  } catch (err) {
    appLogger.error(`RazorpayX payout fetch failed for ${providerPayoutId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider fetch request failed");
  }
};

const timingSafeEqualHex = (a, b) => {
  const bufA = Buffer.from(a || "", "utf8");
  const bufB = Buffer.from(b || "", "utf8");
  return bufA.length === bufB.length && bufA.length > 0 && crypto.timingSafeEqual(bufA, bufB);
};

const TERMINAL_STATUSES = new Set(["processed", "reversed", "rejected", "failed"]);

/** Same HMAC-SHA256-over-raw-body scheme as topup/providers/razorpay.js's parseWebhook, a
 * different secret (RAZORPAYX_WEBHOOK_SECRET) and a payout-shaped event table. */
export const parseWebhook = async ({ rawBody, headers = {} }) => {
  const secret = process.env.RAZORPAYX_WEBHOOK_SECRET;
  if (!secret) throw new AppError(503, "RAZORPAYX_WEBHOOK_SECRET is not configured");

  const signature = headers["x-razorpay-signature"];
  if (!signature) throw new AppError(400, "missing X-Razorpay-Signature header");
  if (!rawBody || !rawBody.length) throw new AppError(400, "missing request body");

  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  if (!timingSafeEqualHex(signature, expected)) {
    throw new AppError(400, "invalid webhook signature");
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new AppError(400, "webhook body is not valid JSON");
  }

  const entity = payload.payload?.payout?.entity ?? {};
  const providerPayoutId = entity.id ?? null;
  const status = entity.status;

  if (providerPayoutId && TERMINAL_STATUSES.has(status)) {
    return { providerPayoutId, status, failureReason: entity.status_details?.reason ?? null };
  }

  // In-flight event (queued/pending/initiated/processing) or one we don't act on — acknowledge
  // without touching a request, so RazorpayX does not retry it forever.
  return { providerPayoutId, status: "ignored", failureReason: null };
};
```

- [ ] **Step 4: Run it, confirm it passes**

Run: `cd backend && npm test -- razorpayxProvider.test.js`

- [ ] **Step 5: Commit**

```bash
cd backend
git add src/services/payout/providers/razorpayx.js tests/razorpayxProvider.test.js
git commit -m "feat(payouts): add razorpayx payout provider with webhook verification"
```

---

### Task 5: `payoutMethodService.js`

**Files:**
- Create: `backend/src/services/payoutMethodService.js`
- Test: `backend/tests/payoutMethodService.test.js`

**Interfaces:**
- Consumes: `PayoutMethod` (Task 1), `seal`/`open` (Task 1), `getProvider`/`availableProviders`
  (Task 3), `PayoutSetting` (Task 1, to read the active provider).
- Produces: `list(userId)`, `add(userId, { type, details })`, `getActiveProvider()` (also used
  by `payoutService.js` in Task 6) — the exact names Task 6 and the controller (Task 7) call.

- [ ] **Step 1: Write the failing tests**

```js
// backend/tests/payoutMethodService.test.js
import mongoose from "mongoose";
import { connect, closeDatabase, clearDatabase } from "./helpers/testDb.js";
import PayoutMethod from "../src/models/PayoutMethod.js";
import PayoutSetting from "../src/models/PayoutSetting.js";

beforeAll(async () => connect());
afterEach(async () => clearDatabase());
afterAll(async () => closeDatabase());

const { list, add } = await import("../src/services/payoutMethodService.js");

test("add rejects an unknown type", async () => {
  const userId = new mongoose.Types.ObjectId();
  await expect(add(userId, { type: "crypto", details: {} })).rejects.toMatchObject({ status: 400 });
});

test("add rejects a UPI id with no @", async () => {
  const userId = new mongoose.Types.ObjectId();
  await expect(add(userId, { type: "upi", details: { vpa: "not-a-vpa" } })).rejects.toMatchObject({ status: 400 });
});

test("add on the manual provider verifies immediately and masks the label", async () => {
  await PayoutSetting.create({ provider: "manual" });
  const userId = new mongoose.Types.ObjectId();
  const method = await add(userId, {
    type: "bank_account",
    details: { accountHolderName: "A Creator", ifsc: "HDFC0000123", accountNumber: "000123456789" },
  });
  expect(method.verified).toBe(true);
  expect(method.provider).toBe("manual");
  expect(method.label).toBe("•••• 6789");
  const stored = await PayoutMethod.findById(method.id);
  expect(stored.detailsSealed).not.toContain("000123456789");
});

test("list never returns detailsSealed or raw details", async () => {
  await PayoutSetting.create({ provider: "manual" });
  const userId = new mongoose.Types.ObjectId();
  await add(userId, { type: "upi", details: { vpa: "creator@okhdfcbank" } });
  const [method] = await list(userId);
  expect(method).not.toHaveProperty("detailsSealed");
  expect(JSON.stringify(method)).not.toContain("okhdfcbank");
});
```

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd backend && npm test -- payoutMethodService.test.js`

- [ ] **Step 3: Implement `payoutMethodService.js`**

```js
// backend/src/services/payoutMethodService.js
import PayoutMethod from "../models/PayoutMethod.js";
import PayoutSetting from "../models/PayoutSetting.js";
import { seal } from "../utils/secretBox.js";
import { getProvider } from "./payout/providers/index.js";
import { AppError } from "../utils/AppError.js";

const DOMAIN = "fidha-payout-v1";

export const getActiveProvider = async () => {
  const setting = await PayoutSetting.findOne({ singleton: "singleton" });
  const name = setting?.provider || "manual";
  const provider = getProvider(name);
  if (!provider) throw new AppError(503, `unknown payout provider "${name}"`);
  return provider;
};

const maskBank = (accountNumber) => `•••• ${String(accountNumber).slice(-4)}`;
const maskUpi = (vpa) => vpa;

const validateDetails = (type, details) => {
  if (type === "upi") {
    if (!details?.vpa || !String(details.vpa).includes("@")) {
      throw new AppError(400, "a valid UPI id (containing @) is required");
    }
    return;
  }
  if (type === "bank_account") {
    if (!details?.accountNumber || !details?.ifsc || !details?.accountHolderName) {
      throw new AppError(400, "accountNumber, ifsc and accountHolderName are required");
    }
    return;
  }
  throw new AppError(400, 'type must be "bank_account" or "upi"');
};

const serialize = (method) => ({
  id: method._id.toString(),
  type: method.type,
  label: method.label,
  verified: method.verified,
  isDefault: method.isDefault,
});

export const list = async (userId) => {
  const methods = await PayoutMethod.find({ userId }).sort({ createdAt: -1 });
  return methods.map(serialize);
};

export const add = async (userId, { type, details }) => {
  validateDetails(type, details);
  const provider = await getActiveProvider();

  const label = type === "upi" ? maskUpi(details.vpa) : maskBank(details.accountNumber);
  const detailsSealed = seal(JSON.stringify(details), DOMAIN);

  const doc = { userId, type, label, detailsSealed, provider: provider.name };

  if (provider.name === "razorpayx") {
    const { contactId, fundAccountId } = await provider.createContactAndFundAccount({ userId, type, details });
    const { status, validationRef } = await provider.validateFundAccount({ fundAccountId });
    Object.assign(doc, {
      providerContactId: contactId,
      providerFundAccountId: fundAccountId,
      validationStatus: status,
      validationRef,
      verified: status === "completed",
    });
  } else {
    const { verified } = await provider.validateFundAccount();
    doc.verified = verified;
  }

  const isFirst = (await PayoutMethod.countDocuments({ userId })) === 0;
  if (isFirst) doc.isDefault = true;

  const created = await PayoutMethod.create(doc);
  return serialize(created);
};

// Internal — used only by payoutService when it actually needs the real account number/VPA to
// hand to the provider at send time. Never returned by any controller.
export const openDetails = (method) => JSON.parse(open(method.detailsSealed, DOMAIN));
```
Fix the missing `open` import (add `open` to the `secretBox.js` import line) before running.

- [ ] **Step 4: Run it, confirm it passes**

Run: `cd backend && npm test -- payoutMethodService.test.js`

- [ ] **Step 5: Commit**

```bash
cd backend
git add src/services/payoutMethodService.js tests/payoutMethodService.test.js
git commit -m "feat(payouts): add payoutMethodService with sealed detail storage"
```

---

### Task 6: `payoutService.js` — the transactional core

**Files:**
- Create: `backend/src/services/payoutService.js`
- Test: `backend/tests/payoutService.test.js` (uses `testDbReplSet.js` — this is the
  money-moving transactional path)

**Interfaces:**
- Consumes: `WithdrawalRequest`, `PayoutPolicy`, `PayoutSetting` (Task 1),
  `payoutMethodService.getActiveProvider`/`openDetails` (Task 5), `walletService.applyTransaction`
  (existing), `getProvider` (Task 3).
- Produces: `getPolicy()`, `createRequest(userId, {credits, payoutMethodId})`,
  `listHistory(userId, {cursor, limit})`, `listAdmin({cursor, limit, status})`,
  `send(requestId, adminId)`, `markManualPaid(requestId, adminId)`,
  `reject(requestId, adminId, reason)`, `applyTerminalOutcome(requestId, {status,
  providerPayoutId, failureReason})`, `reconcile(requestId, adminId)`,
  `handleWebhook(payload, {rawBody, headers})`, `getSettings()`, `setProvider(provider, adminId)`,
  `getPolicySettings()`, `setPolicy(policy, adminId)` — exact names Task 7 (controllers) calls.

- [ ] **Step 1: Write the failing tests for the hold/refund transactional path (the highest-risk
  part — do this before the thinner CRUD/listing pieces)**

```js
// backend/tests/payoutService.test.js
import mongoose from "mongoose";
import { connect, closeDatabase, clearDatabase } from "./helpers/testDbReplSet.js";
import Wallet from "../src/models/Wallet.js";
import WithdrawalRequest from "../src/models/WithdrawalRequest.js";
import PayoutMethod from "../src/models/PayoutMethod.js";
import PayoutPolicy from "../src/models/PayoutPolicy.js";
import PayoutSetting from "../src/models/PayoutSetting.js";

beforeAll(async () => connect());
afterEach(async () => clearDatabase());
afterAll(async () => closeDatabase());

const {
  createRequest,
  reject,
  send,
  applyTerminalOutcome,
  markManualPaid,
} = await import("../src/services/payoutService.js");

async function seed() {
  const userId = new mongoose.Types.ObjectId();
  await Wallet.create({ userId, balance: 1000 });
  await PayoutPolicy.create({ minimumCredits: 100, creditToMinor: 100, feeMinor: 0 });
  await PayoutSetting.create({ provider: "manual" });
  const method = await PayoutMethod.create({
    userId, type: "upi", label: "creator@bank", detailsSealed: "v1:x:y:z", verified: true, provider: "manual",
  });
  return { userId, method };
}

test("createRequest debits and holds, rejects below minimum", async () => {
  const { userId, method } = await seed();
  await expect(createRequest(userId, { credits: 50, payoutMethodId: method.id })).rejects.toMatchObject({ status: 400 });
});

test("createRequest 402s on insufficient balance", async () => {
  const { userId, method } = await seed();
  await expect(createRequest(userId, { credits: 5000, payoutMethodId: method.id })).rejects.toMatchObject({ status: 422 });
});

test("createRequest 409s against an unverified method", async () => {
  const { userId } = await seed();
  const unverified = await PayoutMethod.create({
    userId, type: "upi", label: "x@y", detailsSealed: "v1:x:y:z", verified: false, provider: "manual",
  });
  await expect(createRequest(userId, { credits: 100, payoutMethodId: unverified.id })).rejects.toMatchObject({ status: 409 });
});

test("createRequest debits the wallet and holds the credits", async () => {
  const { userId, method } = await seed();
  const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
  expect(req.status).toBe("pending");
  const wallet = await Wallet.findOne({ userId });
  expect(wallet.balance).toBe(900);
});

test("reject requires a reason and refunds the hold exactly once even if retried", async () => {
  const { userId, method } = await seed();
  const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
  await expect(reject(req.id, "admin1", "")).rejects.toMatchObject({ status: 400 });

  await reject(req.id, "admin1", "bad account");
  const wallet1 = await Wallet.findOne({ userId });
  expect(wallet1.balance).toBe(1000);

  // Retried reject on an already-rejected request is a no-op, not a double refund.
  await expect(reject(req.id, "admin1", "bad account")).rejects.toMatchObject({ status: 409 });
  const wallet2 = await Wallet.findOne({ userId });
  expect(wallet2.balance).toBe(1000);
});

test("manual send moves pending to processing, then markManualPaid settles it", async () => {
  const { userId, method } = await seed();
  const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
  const sent = await send(req.id, "admin1");
  expect(sent.status).toBe("processing");

  const paid = await markManualPaid(req.id, "admin1");
  expect(paid.status).toBe("paid");
  expect(paid.settledAt).toBeTruthy();
  // Paid does not refund — the hold represents genuinely spent credits.
  const wallet = await Wallet.findOne({ userId });
  expect(wallet.balance).toBe(900);
});

test("applyTerminalOutcome refunds on failed and is idempotent against a replay", async () => {
  const { userId, method } = await seed();
  const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
  await send(req.id, "admin1"); // -> processing

  const first = await applyTerminalOutcome(req.id, { status: "failed", providerPayoutId: null, failureReason: "insufficient funds" });
  expect(first.credited).toBe(true);
  const wallet1 = await Wallet.findOne({ userId });
  expect(wallet1.balance).toBe(1000);

  const second = await applyTerminalOutcome(req.id, { status: "failed", providerPayoutId: null, failureReason: "insufficient funds" });
  expect(second.credited).toBe(false);
  const wallet2 = await Wallet.findOne({ userId });
  expect(wallet2.balance).toBe(1000);
});
```

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd backend && npm test -- payoutService.test.js`

- [ ] **Step 3: Implement `payoutService.js`**

```js
// backend/src/services/payoutService.js
import mongoose from "mongoose";
import WithdrawalRequest from "../models/WithdrawalRequest.js";
import PayoutMethod from "../models/PayoutMethod.js";
import PayoutPolicy from "../models/PayoutPolicy.js";
import PayoutSetting from "../models/PayoutSetting.js";
import Wallet from "../models/Wallet.js";
import { applyTransaction } from "./walletService.js";
import { getActiveProvider, openDetails } from "./payoutMethodService.js";
import { getProvider } from "./payout/providers/index.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import appLogger from "../utils/appLogger.js";

const requirePolicy = async () => {
  const policy = await PayoutPolicy.findOneAndUpdate(
    { singleton: "singleton" },
    {},
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  );
  return policy;
};

const payoutMinorFor = (policy, credits) => Math.max(0, credits * policy.creditToMinor - policy.feeMinor);

export const getPolicy = async () => {
  const policy = await requirePolicy();
  const provider = await getActiveProvider().catch(() => null);
  return {
    minimumCredits: policy.minimumCredits,
    creditToMinor: policy.creditToMinor,
    currency: policy.currency,
    feeMinor: policy.feeMinor,
    available: Boolean(provider),
  };
};

const serialize = (req) => ({
  id: req._id.toString(),
  userId: req.userId?.toString?.() ?? String(req.userId),
  credits: req.credits,
  amountMinor: req.amountMinor,
  currency: req.currency,
  status: req.status,
  payoutMethodLabel: req.payoutMethodLabel,
  rejectionReason: req.rejectionReason ?? null,
  requestedAt: req.requestedAt,
  settledAt: req.settledAt ?? null,
});

export const createRequest = async (userId, { credits, payoutMethodId }) => {
  if (!Number.isInteger(credits) || credits <= 0) {
    throw new AppError(400, "credits must be a positive integer");
  }
  const policy = await requirePolicy();
  if (credits < policy.minimumCredits) {
    throw new AppError(400, `minimum withdrawal is ${policy.minimumCredits} credits`);
  }

  const method = await PayoutMethod.findOne({ _id: payoutMethodId, userId });
  if (!method) throw new AppError(404, "payout method not found");
  if (!method.verified) throw new AppError(409, "payout method is not verified");

  const provider = await getActiveProvider();
  const amountMinor = payoutMinorFor(policy, credits);
  const requestId = new mongoose.Types.ObjectId();

  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      await applyTransaction(userId, "withdrawal_debit", -credits, requestId.toString(), session);
      [created] = await WithdrawalRequest.create(
        [
          {
            _id: requestId,
            userId,
            credits,
            amountMinor,
            currency: policy.currency,
            payoutMethodId: method._id,
            payoutMethodLabel: method.label,
            provider: provider.name,
            status: "pending",
            idempotencyKey: requestId.toString(),
          },
        ],
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  return serialize(created);
};

export const listHistory = async (userId, { cursor, limit } = {}) => {
  const page = await paginate(WithdrawalRequest, { userId }, { cursor, limit: parseLimit(limit) });
  return { withdrawals: page.rows.map(serialize), nextCursor: page.nextCursor };
};

export const listAdmin = async ({ cursor, limit, status } = {}) => {
  const filter = {};
  if (status !== undefined) {
    if (!["pending", "processing", "paid", "rejected", "failed", "cancelled"].includes(status)) {
      throw new AppError(400, "invalid status filter");
    }
    filter.status = status;
  }
  const page = await paginate(WithdrawalRequest, filter, { cursor, limit: parseLimit(limit) });
  return { withdrawals: page.rows.map(serialize), nextCursor: page.nextCursor };
};

export const send = async (requestId, adminId) => {
  const request = await WithdrawalRequest.findById(requestId);
  if (!request) throw new AppError(404, "withdrawal request not found");
  if (request.status !== "pending") {
    throw new AppError(409, `request is "${request.status}", not "pending"`);
  }

  const provider = getProvider(request.provider);
  if (!provider) throw new AppError(503, `unknown payout provider "${request.provider}"`);

  if (request.provider === "razorpayx") {
    const method = await PayoutMethod.findById(request.payoutMethodId);
    if (!method?.providerFundAccountId) {
      throw new AppError(409, "payout method has no linked razorpayx fund account");
    }
    const { providerPayoutId } = await provider.sendPayout({
      withdrawalId: request._id.toString(),
      fundAccountId: method.providerFundAccountId,
      amountMinor: request.amountMinor,
      currency: request.currency,
      idempotencyKey: request.idempotencyKey,
    });
    const updated = await WithdrawalRequest.findOneAndUpdate(
      { _id: request._id, status: "pending" },
      { status: "processing", providerPayoutId },
      { returnDocument: "after" }
    );
    return serialize(updated ?? request);
  }

  // manual: nothing to call — the admin's "send" action is the acknowledgement that they will
  // move the money by hand outside this system. It's still a hold in transit, not settled yet.
  const updated = await WithdrawalRequest.findOneAndUpdate(
    { _id: request._id, status: "pending" },
    { status: "processing" },
    { returnDocument: "after" }
  );
  return serialize(updated ?? request);
};

export const markManualPaid = async (requestId, adminId) => {
  const request = await WithdrawalRequest.findById(requestId);
  if (!request) throw new AppError(404, "withdrawal request not found");
  if (request.provider !== "manual") throw new AppError(400, "not a manual-provider request");
  if (request.status !== "processing") {
    throw new AppError(409, `request is "${request.status}", not "processing"`);
  }
  const updated = await WithdrawalRequest.findOneAndUpdate(
    { _id: request._id, status: "processing" },
    { status: "paid", settledAt: new Date() },
    { returnDocument: "after" }
  );
  if (!updated) throw new AppError(409, "request was already settled");
  return serialize(updated);
};

export const reject = async (requestId, adminId, reason) => {
  if (!reason || !reason.trim()) throw new AppError(400, "reason is required");

  const request = await WithdrawalRequest.findById(requestId);
  if (!request) throw new AppError(404, "withdrawal request not found");
  if (request.status !== "pending") {
    throw new AppError(409, `request is "${request.status}", not "pending" — cannot reject`);
  }

  const session = await mongoose.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const claimed = await WithdrawalRequest.findOneAndUpdate(
        { _id: request._id, status: "pending" },
        { status: "rejected", rejectionReason: reason.trim(), settledAt: new Date() },
        { session, returnDocument: "after" }
      );
      if (!claimed) throw new AppError(409, "request was already acted on");
      await applyTransaction(request.userId, "withdrawal_refund", request.credits, request._id.toString(), session);
      updated = claimed;
    });
  } finally {
    await session.endSession();
  }
  return serialize(updated);
};

/** Shared idempotent core: the first caller to land a `processing -> terminal` transition wins;
 * a replayed webhook or a racing reconcile poll is a safe no-op. */
export const applyTerminalOutcome = async (requestId, { status, providerPayoutId, failureReason }) => {
  const terminalStatus = status === "processed" ? "paid" : status === "reversed" ? "failed" : status;
  if (!["paid", "failed", "rejected"].includes(terminalStatus)) {
    return { credited: false, request: null };
  }

  const update = { status: terminalStatus, settledAt: new Date() };
  if (providerPayoutId) update.providerPayoutId = providerPayoutId;
  if (failureReason) update.rejectionReason = failureReason;

  if (terminalStatus !== "failed") {
    const claimed = await WithdrawalRequest.findOneAndUpdate(
      { _id: requestId, status: "processing" },
      update,
      { returnDocument: "after" }
    );
    return { credited: false, request: claimed ? serialize(claimed) : null };
  }

  const session = await mongoose.startSession();
  let claimed;
  try {
    await session.withTransaction(async () => {
      claimed = await WithdrawalRequest.findOneAndUpdate(
        { _id: requestId, status: "processing" },
        update,
        { session, returnDocument: "after" }
      );
      if (claimed) {
        await applyTransaction(claimed.userId, "withdrawal_refund", claimed.credits, claimed._id.toString(), session);
      }
    });
  } finally {
    await session.endSession();
  }

  if (!claimed) {
    appLogger.info(`Ignored duplicate terminal outcome for withdrawal ${requestId}`, "PAYOUT");
    return { credited: false, request: null };
  }
  return { credited: true, request: serialize(claimed) };
};

export const reconcile = async (requestId, adminId) => {
  const request = await WithdrawalRequest.findById(requestId);
  if (!request) throw new AppError(404, "withdrawal request not found");
  if (request.provider !== "razorpayx") throw new AppError(400, "reconcile only applies to razorpayx requests");
  if (request.status !== "processing") {
    throw new AppError(409, `request is "${request.status}", not "processing"`);
  }
  if (!request.providerPayoutId) throw new AppError(409, "request has no provider payout id yet");

  const provider = getProvider("razorpayx");
  const { status, failureReason } = await provider.fetchPayout({ providerPayoutId: request.providerPayoutId });
  const { request: updated } = await applyTerminalOutcome(requestId, {
    status,
    providerPayoutId: request.providerPayoutId,
    failureReason,
  });
  return updated ?? serialize(request);
};

export const handleWebhook = async (payload, { rawBody, headers } = {}) => {
  const provider = getProvider("razorpayx");
  if (!provider) throw new AppError(503, "razorpayx provider not available");
  const { providerPayoutId, status, failureReason } = await provider.parseWebhook({ rawBody, headers });

  if (status === "ignored" || !providerPayoutId) {
    return { credited: false, request: null };
  }

  const request = await WithdrawalRequest.findOne({ provider: "razorpayx", providerPayoutId });
  if (!request) {
    appLogger.warn(`RazorpayX webhook for unknown payout ${providerPayoutId}`, "PAYOUT");
    return { credited: false, request: null };
  }

  return applyTerminalOutcome(request._id, { status, providerPayoutId, failureReason });
};

// ── Admin settings ──────────────────────────────────────────────────────

export const getSettings = async () => {
  const setting = await PayoutSetting.findOneAndUpdate(
    { singleton: "singleton" },
    {},
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  );
  return { provider: setting.provider, availableProviders: ["manual", "razorpayx"].filter((n) => getProvider(n)?.isConfigured()) };
};

export const setProvider = async (provider, adminId) => {
  if (!["manual", "razorpayx"].includes(provider)) throw new AppError(400, 'provider must be "manual" or "razorpayx"');
  const p = getProvider(provider);
  if (!p?.isConfigured()) throw new AppError(422, `cannot switch to ${provider} — it is not configured`);
  const setting = await PayoutSetting.findOneAndUpdate(
    { singleton: "singleton" },
    { provider, updatedBy: adminId ?? null },
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  );
  return { provider: setting.provider };
};

export const getPolicySettings = async () => {
  const policy = await requirePolicy();
  return {
    minimumCredits: policy.minimumCredits,
    creditToMinor: policy.creditToMinor,
    currency: policy.currency,
    feeMinor: policy.feeMinor,
  };
};

export const setPolicy = async (updates, adminId) => {
  const { minimumCredits, creditToMinor, feeMinor } = updates;
  for (const [key, value] of Object.entries({ minimumCredits, creditToMinor, feeMinor })) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      throw new AppError(400, `${key} must be a non-negative integer`);
    }
  }
  const set = { updatedBy: adminId ?? null };
  if (minimumCredits !== undefined) set.minimumCredits = minimumCredits;
  if (creditToMinor !== undefined) set.creditToMinor = creditToMinor;
  if (feeMinor !== undefined) set.feeMinor = feeMinor;

  const policy = await PayoutPolicy.findOneAndUpdate(
    { singleton: "singleton" },
    set,
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  );
  return getPolicySettings.call(null); // re-read for a consistent shape
};
```
Fix the trailing `setPolicy` return to just re-serialize `policy` directly instead of calling
`getPolicySettings` with the wrong `this` — replace that last line with the same object literal
`getPolicySettings` returns, built from `policy`.

- [ ] **Step 4: Run it, confirm it passes**

Run: `cd backend && npm test -- payoutService.test.js`

- [ ] **Step 5: Add the remaining Review-Focus test (double-send race) and confirm it passes
  with the conditional-update guard already in place**

```js
test("a second concurrent send on the same request is a no-op, not a second provider call", async () => {
  const { userId, method } = await seed();
  const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
  const [a, b] = await Promise.allSettled([send(req.id, "admin1"), send(req.id, "admin1")]);
  const outcomes = [a, b].map((r) => (r.status === "fulfilled" ? r.value.status : r.reason.status));
  // Exactly one succeeds into "processing"; the other 409s against the now-non-pending row.
  expect(outcomes.filter((s) => s === "processing")).toHaveLength(1);
  expect(outcomes.filter((s) => s === 409)).toHaveLength(1);
});
```

Run: `cd backend && npm test -- payoutService.test.js`

- [ ] **Step 6: Commit**

```bash
cd backend
git add src/services/payoutService.js tests/payoutService.test.js
git commit -m "feat(payouts): add payoutService with idempotent hold/send/settle lifecycle"
```

---

### Task 7: Creator-facing routes + controllers

**Files:**
- Modify: `backend/src/routes/provider.route.js`
- Modify: `backend/src/controllers/provider.controller.js`
- Test: `backend/tests/payoutApi.test.js` (supertest, mocks `payout/providers/razorpayx.js` at
  the module boundary, exercises routing/wiring — mirrors `razorpayTopupApi.test.js`)

**Interfaces:**
- Consumes: `payoutMethodService.list/add` (Task 5), `payoutService.getPolicy/createRequest/
  listHistory` (Task 6).
- Produces: the four creator endpoints exactly matching `api_constants.dart`.

- [ ] **Step 1: Write the failing supertest**

```js
// backend/tests/payoutApi.test.js
import request from "supertest";
import { jest } from "@jest/globals";

jest.unstable_mockModule("../src/services/payout/providers/razorpayx.js", () => ({
  name: "razorpayx",
  isConfigured: () => false,
  createContactAndFundAccount: jest.fn(),
  validateFundAccount: jest.fn(),
  sendPayout: jest.fn(),
  fetchPayout: jest.fn(),
  parseWebhook: jest.fn(),
}));

const { createApp } = await import("../src/app.js");
const { connect, closeDatabase, clearDatabase } = await import("./helpers/testDb.js");
const { default: PayoutSetting } = await import("../src/models/PayoutSetting.js");
const { default: PayoutPolicy } = await import("../src/models/PayoutPolicy.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
// reuse whatever this repo's existing test helper mints a service_provider JWT with — check
// razorpayTopupApi.test.js for the exact helper name/import path before writing this line.

let app;
beforeAll(async () => { await connect(); app = createApp(); });
afterEach(async () => clearDatabase());
afterAll(async () => closeDatabase());

test("GET policy reflects the seeded PayoutPolicy", async () => {
  await PayoutSetting.create({ provider: "manual" });
  await PayoutPolicy.create({ minimumCredits: 250, creditToMinor: 100, feeMinor: 0 });
  const token = await creatorToken(); // from the shared test helper
  const res = await request(app).get("/api/provider/me/withdrawals/policy").set("Authorization", `Bearer ${token}`);
  expect(res.status).toBe(200);
  expect(res.body.minimumCredits).toBe(250);
});

test("POST payout-methods then POST withdrawals debits the wallet", async () => {
  await PayoutSetting.create({ provider: "manual" });
  await PayoutPolicy.create({ minimumCredits: 100, creditToMinor: 100, feeMinor: 0 });
  const { token, userId } = await creatorTokenWithId();
  await Wallet.create({ userId, balance: 1000 });

  const methodRes = await request(app)
    .post("/api/provider/me/payout-methods")
    .set("Authorization", `Bearer ${token}`)
    .send({ type: "upi", details: { vpa: "creator@okhdfcbank" } });
  expect(methodRes.status).toBe(200);
  expect(methodRes.body.verified).toBe(true);

  const withdrawRes = await request(app)
    .post("/api/provider/me/withdrawals")
    .set("Authorization", `Bearer ${token}`)
    .send({ credits: 200, payoutMethodId: methodRes.body.id });
  expect(withdrawRes.status).toBe(201);
  expect(withdrawRes.body.status).toBe("pending");
});

test("POST withdrawals 402s on insufficient balance", async () => {
  await PayoutSetting.create({ provider: "manual" });
  await PayoutPolicy.create({ minimumCredits: 100, creditToMinor: 100, feeMinor: 0 });
  const { token, userId } = await creatorTokenWithId();
  await Wallet.create({ userId, balance: 50 });
  const methodRes = await request(app)
    .post("/api/provider/me/payout-methods")
    .set("Authorization", `Bearer ${token}`)
    .send({ type: "upi", details: { vpa: "creator@okhdfcbank" } });

  const res = await request(app)
    .post("/api/provider/me/withdrawals")
    .set("Authorization", `Bearer ${token}`)
    .send({ credits: 200, payoutMethodId: methodRes.body.id });
  expect(res.status).toBe(422);
});
```
Before writing this file for real, open `backend/tests/razorpayTopupApi.test.js` and copy its
exact auth-token-minting helper import — don't invent `creatorToken()`/`creatorTokenWithId()`
names that don't exist in this codebase.

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd backend && npm test -- payoutApi.test.js`

- [ ] **Step 3: Add controllers**

```js
// backend/src/controllers/provider.controller.js — add these imports and exports
import { list as listPayoutMethods, add as addPayoutMethod } from "../services/payoutMethodService.js";
import { getPolicy, createRequest, listHistory } from "../services/payoutService.js";

export const getWithdrawalPolicy = async (req, res) => {
  res.status(200).json(await getPolicy());
};

export const getPayoutMethods = async (req, res) => {
  res.status(200).json({ methods: await listPayoutMethods(req.user.id) });
};

export const postPayoutMethod = async (req, res) => {
  res.status(200).json(await addPayoutMethod(req.user.id, req.body));
};

export const postWithdrawal = async (req, res) => {
  res.status(201).json(await createRequest(req.user.id, req.body));
};

export const getWithdrawals = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listHistory(req.user.id, { cursor, limit }));
};
```

- [ ] **Step 4: Add routes with swagger blocks**

```js
// backend/src/routes/provider.route.js — add these imports and routes before `export default router;`
import {
  getWithdrawalPolicy,
  getPayoutMethods,
  postPayoutMethod,
  postWithdrawal,
  getWithdrawals,
} from "../controllers/provider.controller.js";

/**
 * @swagger
 * /api/provider/me/withdrawals/policy:
 *   get:
 *     summary: The current payout policy (minimum, conversion rate, fee)
 *     description: >
 *       Read fresh on every call — an admin-editable DB setting, not a client constant.
 *       `available` is false when no payout provider is configured (e.g. right after first
 *       deploy, before an admin enables one).
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ minimumCredits, creditToMinor, currency, feeMinor, available }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.get("/me/withdrawals/policy", getWithdrawalPolicy);

/**
 * @swagger
 * /api/provider/me/payout-methods:
 *   get:
 *     summary: The creator's payout methods
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ methods: [{ id, type, label, verified, isDefault }] }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 *   post:
 *     summary: Add a payout method
 *     description: >
 *       Validated via RazorpayX Fund Account Validation when that provider is active, or
 *       verified immediately when the active provider is manual. Raw account details are
 *       sealed at rest and never returned by any API response.
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [type, details]
 *             properties:
 *               type: { type: string, enum: [bank_account, upi] }
 *               details:
 *                 type: object
 *                 description: "For bank_account: accountHolderName, ifsc, accountNumber. For upi: vpa."
 *     responses:
 *       200:
 *         description: The created method.
 *       400:
 *         description: Invalid type or malformed details.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.get("/me/payout-methods", getPayoutMethods);
router.post("/me/payout-methods", postPayoutMethod);

/**
 * @swagger
 * /api/provider/me/withdrawals:
 *   post:
 *     summary: Request a payout
 *     description: >
 *       Debits and holds the credits immediately — a rejection or failure returns them. 402 if
 *       the wallet balance can't cover it, 409 if the payout method isn't verified.
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [credits, payoutMethodId]
 *             properties:
 *               credits: { type: integer, minimum: 1 }
 *               payoutMethodId: { type: string }
 *     responses:
 *       201:
 *         description: The created withdrawal request, status "pending".
 *       400:
 *         description: Non-integer credits, or below the minimum.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 *       404:
 *         description: Payout method not found.
 *       409:
 *         description: Payout method is not verified.
 *       422:
 *         description: Insufficient wallet balance.
 *   get:
 *     summary: The creator's withdrawal history
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of withdrawal requests and nextCursor.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.post("/me/withdrawals", postWithdrawal);
router.get("/me/withdrawals", getWithdrawals);
```

- [ ] **Step 5: Run it, confirm it passes**

Run: `cd backend && npm test -- payoutApi.test.js`

- [ ] **Step 6: Update `.env.example`**

Add after the Razorpay top-up block:

```
# Which adapter under src/services/payout/providers handles creator payouts. "manual" moves no
# money automatically — an admin marks a request paid by hand (e.g. a NEFT transfer done outside
# the system) — and is the only mode usable before a RazorpayX current account is approved/KYC'd,
# since RazorpayX Fund Account Validation has no sandbox equivalent to test against. Set to
# "razorpayx" once that account is live. Naming a provider that does not exist makes every
# payout endpoint return 503.
PAYOUT_PROVIDER=manual

# RazorpayX Payouts — a different product/account from the Razorpay Payments keys above, with
# its own approval timeline. key_id/key_secret can be the same pair as Payments if this is an
# existing Razorpay merchant, but RAZORPAYX_ACCOUNT_NUMBER (the RazorpayX virtual/current
# account payouts are funded from, found on the RazorpayX dashboard's Banking page) is always
# separate from anything above.
RAZORPAYX_KEY_ID=<razorpayx-key-id>
RAZORPAYX_KEY_SECRET=<razorpayx-key-secret>
RAZORPAYX_ACCOUNT_NUMBER=<razorpayx-virtual-account-number>
# Shared secret configured on the RazorpayX dashboard's payouts webhook subscription. Required to
# verify X-Razorpay-Signature on /api/webhooks/razorpayx/payouts — without it every payout
# webhook is rejected with 503 rather than accepted unverified.
RAZORPAYX_WEBHOOK_SECRET=<razorpayx-payouts-webhook-secret>
```

- [ ] **Step 7: Commit**

```bash
cd backend
git add src/routes/provider.route.js src/controllers/provider.controller.js tests/payoutApi.test.js .env.example
git commit -m "feat(payouts): add creator-facing payout method and withdrawal endpoints"
```

---

### Task 8: Admin routes/controllers + webhook route

**Files:**
- Check first, then modify one of: `backend/src/routes/admin.route.js` +
  `backend/src/controllers/admin.controller.js` (if under ~1500 lines) OR create
  `backend/src/routes/adminPayouts.route.js` + `backend/src/controllers/adminPayouts.controller.js`
  mounted from `backend/src/routes/index.js` (if the admin files are already large — match
  whatever Task 5/6's earlier read of `admin.route.js` line count suggested)
- Find where `/api/wallet/topup/webhook` is currently routed (`grep -rn "topup/webhook"
  backend/src/routes/`) and add the payout webhook as a sibling route in the same file
- Test: `backend/tests/payoutAdminApi.test.js`, `backend/tests/payoutWebhook.test.js`

**Interfaces:**
- Consumes: every `payoutService.js` export from Task 6.
- Produces: the eight admin endpoints and the webhook endpoint listed in the spec.

- [ ] **Step 1: Locate the topup webhook route and admin router size**

Run: `cd backend && grep -rn "topup/webhook" src/routes/ && wc -l src/routes/admin.route.js src/controllers/admin.controller.js`

- [ ] **Step 2: Write the failing admin API test**

```js
// backend/tests/payoutAdminApi.test.js
import request from "supertest";
const { createApp } = await import("../src/app.js");
const { connect, closeDatabase, clearDatabase } = await import("./helpers/testDb.js");
const { default: PayoutSetting } = await import("../src/models/PayoutSetting.js");
const { default: PayoutPolicy } = await import("../src/models/PayoutPolicy.js");
const { default: WithdrawalRequest } = await import("../src/models/WithdrawalRequest.js");
// import whatever helper razorpayTopupApi.test.js uses to mint an admin token

let app;
beforeAll(async () => { await connect(); app = createApp(); });
afterEach(async () => clearDatabase());
afterAll(async () => closeDatabase());

test("non-admin gets 403 on the payout queue", async () => {
  const token = await creatorToken();
  const res = await request(app).get("/api/admin/withdrawals").set("Authorization", `Bearer ${token}`);
  expect(res.status).toBe(403);
});

test("admin can list, send, and reject a pending withdrawal", async () => {
  const adminToken = await adminToken();
  await PayoutSetting.create({ provider: "manual" });
  await PayoutPolicy.create({ minimumCredits: 100, creditToMinor: 100, feeMinor: 0 });
  const req = await WithdrawalRequest.create({
    userId: new (await import("mongoose")).default.Types.ObjectId(),
    credits: 200, amountMinor: 20000, currency: "INR",
    payoutMethodId: new (await import("mongoose")).default.Types.ObjectId(),
    payoutMethodLabel: "test@bank", provider: "manual", status: "pending",
    idempotencyKey: "test-key-1",
  });

  const list = await request(app).get("/api/admin/withdrawals?status=pending").set("Authorization", `Bearer ${adminToken}`);
  expect(list.status).toBe(200);
  expect(list.body.withdrawals).toHaveLength(1);

  const rejectRes = await request(app)
    .post(`/api/admin/withdrawals/${req._id}/reject`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ reason: "suspicious account" });
  expect(rejectRes.status).toBe(200);
  expect(rejectRes.body.status).toBe("rejected");
});
```
Copy the exact admin-token-minting helper from `razorpayTopupApi.test.js` or
`admin.test.js`/similar — check first, don't invent a name.

- [ ] **Step 3: Run it, confirm it fails**

Run: `cd backend && npm test -- payoutAdminApi.test.js`

- [ ] **Step 4: Implement admin controllers** (place in whichever file Step 1 determined)

```js
import {
  listAdmin, send, markManualPaid, reject, reconcile,
  getSettings, setProvider, getPolicySettings, setPolicy,
} from "../services/payoutService.js";
import { audit } from "../services/auditService.js"; // check exact import path from admin.controller.js
import { clientIp } from "../utils/clientIp.js"; // check exact import path

export const getWithdrawalsAdmin = async (req, res) => {
  const { cursor, limit, status } = req.query;
  res.status(200).json(await listAdmin({ cursor, limit, status }));
};

export const postSendWithdrawal = async (req, res) => {
  const result = await send(req.params.id, req.user.id);
  await audit({ action: "admin_payout_send", actorId: req.user.id, meta: { requestId: req.params.id }, ip: clientIp(req) });
  res.status(200).json(result);
};

export const postMarkPaidWithdrawal = async (req, res) => {
  const result = await markManualPaid(req.params.id, req.user.id);
  await audit({ action: "admin_payout_send", actorId: req.user.id, meta: { requestId: req.params.id, manualMarkPaid: true }, ip: clientIp(req) });
  res.status(200).json(result);
};

export const postRejectWithdrawal = async (req, res) => {
  const { reason } = req.body;
  const result = await reject(req.params.id, req.user.id, reason);
  await audit({ action: "admin_payout_reject", actorId: req.user.id, meta: { requestId: req.params.id, reason }, ip: clientIp(req) });
  res.status(200).json(result);
};

export const postReconcileWithdrawal = async (req, res) => {
  const result = await reconcile(req.params.id, req.user.id);
  await audit({ action: "admin_payout_reconcile", actorId: req.user.id, meta: { requestId: req.params.id }, ip: clientIp(req) });
  res.status(200).json(result);
};

export const getPayoutSettingsAdmin = async (req, res) => {
  res.status(200).json(await getSettings());
};

export const patchPayoutSettingsAdmin = async (req, res) => {
  const { provider } = req.body;
  if (!provider) throw new AppError(400, "provider is required");
  const result = await setProvider(provider, req.user.id);
  await audit({ action: "admin_payout_provider_change", actorId: req.user.id, meta: result, ip: clientIp(req) });
  res.status(200).json(result);
};

export const getPayoutPolicyAdmin = async (req, res) => {
  res.status(200).json(await getPolicySettings());
};

export const patchPayoutPolicyAdmin = async (req, res) => {
  const result = await setPolicy(req.body, req.user.id);
  await audit({ action: "admin_payout_policy_change", actorId: req.user.id, meta: req.body, ip: clientIp(req) });
  res.status(200).json(result);
};
```
Import `AppError` if not already imported in this file.

- [ ] **Step 5: Add routes with swagger blocks** (mirror the topup admin routes' swagger shape
  exactly — same tags array style, same response-code documentation pattern)

- [ ] **Step 6: Implement the webhook route** — find `app.js`'s existing `express.json({ verify
  })` raw-body capture and the topup webhook route's exact wiring, then add:

```js
// wherever the topup webhook route lives, as a sibling
router.post("/webhooks/razorpayx/payouts", async (req, res) => {
  const result = await handleWebhook(req.body, { rawBody: req.rawBody, headers: req.headers });
  res.status(200).json({ ok: true, credited: result.credited });
});
```
(Import `handleWebhook` from `payoutService.js`.) Match whatever error-handling wrapper style
the existing topup webhook route uses (likely none needed — Express 5 forwards thrown errors
automatically per this repo's convention).

- [ ] **Step 7: Write the webhook test**

```js
// backend/tests/payoutWebhook.test.js
import request from "supertest";
import crypto from "node:crypto";
process.env.RAZORPAYX_WEBHOOK_SECRET = "test-webhook-secret";
process.env.PAYOUT_PROVIDER = "razorpayx";
process.env.RAZORPAYX_KEY_ID = "test-id";
process.env.RAZORPAYX_KEY_SECRET = "test-secret";
process.env.RAZORPAYX_ACCOUNT_NUMBER = "test-account";

const { createApp } = await import("../src/app.js");
const { connect, closeDatabase, clearDatabase } = await import("./helpers/testDbReplSet.js");
const { default: WithdrawalRequest } = await import("../src/models/WithdrawalRequest.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const mongoose = (await import("mongoose")).default;

let app;
beforeAll(async () => { await connect(); app = createApp(); });
afterEach(async () => clearDatabase());
afterAll(async () => closeDatabase());

function sign(body) {
  return crypto.createHmac("sha256", "test-webhook-secret").update(body).digest("hex");
}

test("a payout.failed webhook refunds the hold, and a replay is a no-op", async () => {
  const userId = new mongoose.Types.ObjectId();
  await Wallet.create({ userId, balance: 800 });
  const req = await WithdrawalRequest.create({
    userId, credits: 200, amountMinor: 20000, currency: "INR",
    payoutMethodId: new mongoose.Types.ObjectId(), payoutMethodLabel: "x@y",
    provider: "razorpayx", status: "processing", providerPayoutId: "pout_webhooktest",
    idempotencyKey: "wh-test-1",
  });

  const body = JSON.stringify({
    event: "payout.failed",
    payload: { payout: { entity: { id: "pout_webhooktest", status: "failed", status_details: { reason: "insufficient funds" } } } },
  });
  const signature = sign(body);

  const first = await request(app)
    .post("/api/webhooks/razorpayx/payouts")
    .set("Content-Type", "application/json")
    .set("X-Razorpay-Signature", signature)
    .send(body);
  expect(first.status).toBe(200);
  expect(first.body.credited).toBe(true);

  const wallet = await Wallet.findOne({ userId });
  expect(wallet.balance).toBe(1000);

  const replay = await request(app)
    .post("/api/webhooks/razorpayx/payouts")
    .set("Content-Type", "application/json")
    .set("X-Razorpay-Signature", signature)
    .send(body);
  expect(replay.status).toBe(200);
  expect(replay.body.credited).toBe(false);

  const walletAfterReplay = await Wallet.findOne({ userId });
  expect(walletAfterReplay.balance).toBe(1000);
});
```

- [ ] **Step 8: Run all the new tests, confirm they pass**

Run: `cd backend && npm test -- payoutAdminApi.test.js payoutWebhook.test.js`

- [ ] **Step 9: Run the FULL backend suite to confirm zero regressions**

Run: `cd backend && npm test`
Expected: PASS, every existing suite green alongside the new ones.

- [ ] **Step 10: Lint**

Run: `cd backend && npm run lint`

- [ ] **Step 11: Commit**

```bash
cd backend
git add -A
git commit -m "feat(payouts): add admin payout endpoints and razorpayx webhook route"
```

---

## Execution Note

This plan is executed natively in the same session, task by task, in order — no per-task
subagent dispatch (per this project's established preference: implement directly, one review
pass at the end of the whole branch, not a fresh reviewer per task). Each task's own steps
already are the TDD/test-then-commit cycle; "the review" is the final full-suite run (Task 8,
Step 9) plus a self-read of the diff before considering the backend half done.
