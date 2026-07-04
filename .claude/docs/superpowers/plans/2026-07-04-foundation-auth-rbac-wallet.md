# Foundation: Auth, RBAC, Wallet, Seed Tooling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build accounts (User/ServiceProviderProfile), JWT auth, RBAC middleware, a wallet + append-only ledger, service-provider rate setting, and a dev-only seed/topup tool with Swagger docs — the foundation Phases 2 (WebRTC signaling) and 3 (billing) depend on.

**Architecture:** Four normalized Mongoose collections (`User`, `ServiceProviderProfile`, `Wallet`, `WalletTransaction`), a `walletService` that owns all balance mutation through one atomic function, an `authService` that owns hashing/JWT/registration/login, `requireAuth`/`requireRole` middleware for RBAC, and thin controllers/routes wired into the existing `src/routes/index.js` mount point. Seed/topup routes are only attached to the app when `NODE_ENV !== 'production'`.

**Tech Stack:** Express 5, Mongoose, bcryptjs (pure JS, no native build step), jsonwebtoken, Jest + mongodb-memory-server for DB-backed unit tests.

## Global Constraints

- ES modules throughout (`"type": "module"` in `backend/package.json`) — use `import`/`export`, never `require`.
- New endpoints follow the existing routes → controllers pattern (see `backend/src/routes/hello.route.js` / `backend/src/controllers/hello.controller.js`) — no business logic inside `index.js`.
- Every route JSDoc-annotated with `@swagger` so it appears at `/api-docs`, matching the existing convention.
- `role` is fixed at creation for the public API (`/api/auth/register` never accepts a role change) — the seed endpoint is the one exception, since it's trusted test tooling that doesn't exist in production.
- Wallet balance is only ever mutated via `walletService.applyTransaction` — no route/controller writes `Wallet.balance` directly.
- Before running the dev server or `npm test`, `backend/.env` must have `MONGO_URI` (already required by the existing scaffold) and a new `JWT_SECRET` (any string) — this repo's `.env` is git-ignored and not editable by this plan; add it yourself once before Task 5.

---

## File Structure

New files this plan creates, under `backend/`:

```
src/utils/AppError.js
src/models/User.js
src/models/ServiceProviderProfile.js
src/models/Wallet.js
src/models/WalletTransaction.js
src/services/walletService.js
src/services/authService.js
src/middlewares/auth.js
src/controllers/auth.controller.js
src/controllers/provider.controller.js
src/controllers/seed.controller.js
src/routes/auth.route.js
src/routes/provider.route.js
src/routes/seed.route.js
jest.config.mjs
tests/setup.js
tests/helpers/testDb.js
tests/models.test.js
tests/walletService.test.js
tests/authService.test.js
tests/authMiddleware.test.js
```

Modified files:

```
package.json          — add bcryptjs, jsonwebtoken deps; mongodb-memory-server devDep; test script
src/config/swagger.js — add bearerAuth security scheme
src/routes/index.js   — mount auth.route.js and provider.route.js
src/index.js          — conditionally mount seed.route.js when NODE_ENV !== "production"
```

---

### Task 1: Dependencies and Jest ESM setup

**Files:**
- Modify: `backend/package.json`
- Create: `backend/jest.config.mjs`
- Create: `backend/tests/setup.js`
- Create: `backend/tests/sanity.test.js` (deleted at the end of this task once ESM+Jest is confirmed working — it exists only to prove the harness works before real tests depend on it)

**Interfaces:**
- Produces: a working `npm test` command that later tasks' test files can rely on; `tests/setup.js` sets `process.env.JWT_SECRET` and `process.env.NODE_ENV` for every test run.

- [ ] **Step 1: Install runtime and dev dependencies**

Run:
```bash
cd backend
npm install bcryptjs jsonwebtoken
npm install -D mongodb-memory-server
```
Expected: all three added to `package.json` (`bcryptjs`, `jsonwebtoken` under `dependencies`; `mongodb-memory-server` under `devDependencies`).

- [ ] **Step 2: Point the test script at Node's experimental VM modules flag**

Run:
```bash
npm pkg set scripts.test="node --experimental-vm-modules ./node_modules/jest/bin/jest.js"
```
Expected: `package.json`'s `scripts.test` updated. This is required because the project uses native ESM (`"type": "module"`) and Jest 30 needs this flag to load ESM test files without a Babel transform.

- [ ] **Step 3: Create the Jest config**

Create `backend/jest.config.mjs`:
```js
export default {
  testEnvironment: "node",
  setupFiles: ["<rootDir>/tests/setup.js"],
};
```

- [ ] **Step 4: Create the test env setup file**

Create `backend/tests/setup.js`:
```js
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-do-not-use-in-production";
```

- [ ] **Step 5: Write a sanity test to prove the harness works**

Create `backend/tests/sanity.test.js`:
```js
import { describe, it, expect } from "@jest/globals";

describe("jest ESM harness", () => {
  it("runs a basic assertion", () => {
    expect(1 + 1).toBe(2);
  });
});
```

- [ ] **Step 6: Run it**

Run: `npm test`
Expected: `1 passed`, no ESM/module-resolution errors.

- [ ] **Step 7: Delete the sanity test and commit the harness**

Run:
```bash
rm tests/sanity.test.js
git add package.json package-lock.json jest.config.mjs tests/setup.js
git commit -m "chore: add auth/wallet deps and Jest ESM test harness"
```

---

### Task 2: AppError utility

**Files:**
- Create: `backend/src/utils/AppError.js`
- Test: `backend/tests/appError.test.js`

**Interfaces:**
- Produces: `AppError` class, constructor `(status: number, message: string)`, with `.status` and `.message` properties. Consumed by every service/controller/middleware task below, and by the existing global error handler in `src/index.js` (which already reads `err.status` and `err.message`).

- [ ] **Step 1: Write the failing test**

Create `backend/tests/appError.test.js`:
```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- appError.test.js`
Expected: FAIL — `Cannot find module '../src/utils/AppError.js'`

- [ ] **Step 3: Implement**

Create `backend/src/utils/AppError.js`:
```js
export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "AppError";
    this.status = status;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- appError.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/utils/AppError.js tests/appError.test.js
git commit -m "feat: add AppError utility for typed HTTP errors"
```

---

### Task 3: Data models

**Files:**
- Create: `backend/src/models/User.js`
- Create: `backend/src/models/ServiceProviderProfile.js`
- Create: `backend/src/models/Wallet.js`
- Create: `backend/src/models/WalletTransaction.js`
- Create: `backend/tests/helpers/testDb.js`
- Test: `backend/tests/models.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `User` model — fields `email, passwordHash (select:false), name, role, createdAt`. `role` enum `["admin", "user", "service_provider"]`.
  - `ServiceProviderProfile` model — fields `userId (unique), ratePerMinute (default 0), updatedAt`.
  - `Wallet` model — fields `userId (unique), balance (default 0)`.
  - `WalletTransaction` model — fields `walletId, userId, type (enum: seed/topup/call_debit/call_credit), amount, balanceAfter, reference, createdAt`.
  - `tests/helpers/testDb.js` — exports `connectTestDb()`, `clearTestDb()`, `closeTestDb()`, used by every DB-backed test file in this plan.

- [ ] **Step 1: Create the shared in-memory Mongo test helper**

Create `backend/tests/helpers/testDb.js`:
```js
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

let mongod;

export const connectTestDb = async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
};

export const clearTestDb = async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
};

export const closeTestDb = async () => {
  await mongoose.connection.close();
  await mongod.stop();
};
```

- [ ] **Step 2: Write the failing model tests**

Create `backend/tests/models.test.js`:
```js
import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import User from "../src/models/User.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Wallet from "../src/models/Wallet.js";
import WalletTransaction from "../src/models/WalletTransaction.js";

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("User", () => {
  it("requires email, passwordHash, name, and role", async () => {
    await expect(User.create({})).rejects.toThrow();
  });

  it("rejects a duplicate email", async () => {
    await User.create({ email: "a@test.com", passwordHash: "x", name: "A", role: "user" });
    await expect(
      User.create({ email: "a@test.com", passwordHash: "y", name: "B", role: "user" })
    ).rejects.toThrow();
  });

  it("excludes passwordHash from default queries", async () => {
    await User.create({ email: "b@test.com", passwordHash: "x", name: "B", role: "user" });
    const found = await User.findOne({ email: "b@test.com" });
    expect(found.passwordHash).toBeUndefined();
  });

  it("rejects an invalid role", async () => {
    await expect(
      User.create({ email: "c@test.com", passwordHash: "x", name: "C", role: "superadmin" })
    ).rejects.toThrow();
  });
});

describe("ServiceProviderProfile", () => {
  it("defaults ratePerMinute to 0 and enforces one profile per user", async () => {
    const userId = new mongoose.Types.ObjectId();
    const profile = await ServiceProviderProfile.create({ userId });
    expect(profile.ratePerMinute).toBe(0);
    await expect(ServiceProviderProfile.create({ userId })).rejects.toThrow();
  });
});

describe("Wallet", () => {
  it("defaults balance to 0 and enforces one wallet per user", async () => {
    const userId = new mongoose.Types.ObjectId();
    const wallet = await Wallet.create({ userId });
    expect(wallet.balance).toBe(0);
    await expect(Wallet.create({ userId })).rejects.toThrow();
  });
});

describe("WalletTransaction", () => {
  it("requires a valid type enum value", async () => {
    const wallet = await Wallet.create({ userId: new mongoose.Types.ObjectId() });
    await expect(
      WalletTransaction.create({
        walletId: wallet._id,
        userId: wallet.userId,
        type: "not_a_real_type",
        amount: 10,
        balanceAfter: 10,
      })
    ).rejects.toThrow();
  });

  it("stores a valid transaction", async () => {
    const wallet = await Wallet.create({ userId: new mongoose.Types.ObjectId() });
    const txn = await WalletTransaction.create({
      walletId: wallet._id,
      userId: wallet.userId,
      type: "seed",
      amount: 500,
      balanceAfter: 500,
    });
    expect(txn.type).toBe("seed");
    expect(txn.amount).toBe(500);
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm test -- models.test.js`
Expected: FAIL — `Cannot find module '../src/models/User.js'` (and siblings)

- [ ] **Step 4: Implement User model**

Create `backend/src/models/User.js`:
```js
import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ["admin", "user", "service_provider"], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

userSchema.index({ role: 1 });

export default mongoose.model("User", userSchema);
```

Note: `role` is not marked schema-`immutable` on purpose — the seed endpoint (Task 9) intentionally upserts role on existing test users. Immutability for the public API is enforced by `authService.registerUser` never accepting a role change, not by the schema.

- [ ] **Step 5: Implement ServiceProviderProfile model**

Create `backend/src/models/ServiceProviderProfile.js`:
```js
import mongoose from "mongoose";

const serviceProviderProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    ratePerMinute: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: false, updatedAt: true } }
);

export default mongoose.model("ServiceProviderProfile", serviceProviderProfileSchema);
```

- [ ] **Step 6: Implement Wallet model**

Create `backend/src/models/Wallet.js`:
```js
import mongoose from "mongoose";

const walletSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  balance: { type: Number, default: 0 },
});

export default mongoose.model("Wallet", walletSchema);
```

- [ ] **Step 7: Implement WalletTransaction model**

Create `backend/src/models/WalletTransaction.js`:
```js
import mongoose from "mongoose";

const walletTransactionSchema = new mongoose.Schema(
  {
    walletId: { type: mongoose.Schema.Types.ObjectId, ref: "Wallet", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["seed", "topup", "call_debit", "call_credit"], required: true },
    amount: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    reference: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

walletTransactionSchema.index({ walletId: 1, createdAt: -1 });
walletTransactionSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model("WalletTransaction", walletTransactionSchema);
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `npm test -- models.test.js`
Expected: PASS (7 tests)

- [ ] **Step 9: Commit**

```bash
git add src/models tests/models.test.js tests/helpers/testDb.js
git commit -m "feat: add User, ServiceProviderProfile, Wallet, WalletTransaction models"
```

---

### Task 4: Wallet service (`applyTransaction`)

**Files:**
- Create: `backend/src/services/walletService.js`
- Test: `backend/tests/walletService.test.js`

**Interfaces:**
- Consumes: `AppError` (Task 2), `Wallet`/`WalletTransaction` models (Task 3), `tests/helpers/testDb.js` (Task 3).
- Produces: `applyTransaction(userId, type, amount, reference = null) => Promise<{ wallet, transaction }>` — the ONLY function later tasks use to change a wallet balance. `wallet` is the updated Mongoose `Wallet` doc, `transaction` is the created `WalletTransaction` doc.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/walletService.test.js`:
```js
import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import Wallet from "../src/models/Wallet.js";
import WalletTransaction from "../src/models/WalletTransaction.js";
import { applyTransaction } from "../src/services/walletService.js";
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

describe("applyTransaction", () => {
  it("creates a wallet on first credit and records the ledger row", async () => {
    const userId = new mongoose.Types.ObjectId();
    const { wallet, transaction } = await applyTransaction(userId, "seed", 500);

    expect(wallet.balance).toBe(500);
    expect(transaction.type).toBe("seed");
    expect(transaction.amount).toBe(500);
    expect(transaction.balanceAfter).toBe(500);
    expect(transaction.walletId.toString()).toBe(wallet._id.toString());

    const stored = await WalletTransaction.findById(transaction._id);
    expect(stored).not.toBeNull();
  });

  it("accumulates balance across multiple credits", async () => {
    const userId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 500);
    const { wallet } = await applyTransaction(userId, "topup", 250);
    expect(wallet.balance).toBe(750);
  });

  it("debits an existing wallet with sufficient balance", async () => {
    const userId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 500);
    const { wallet, transaction } = await applyTransaction(userId, "call_debit", -120);
    expect(wallet.balance).toBe(380);
    expect(transaction.amount).toBe(-120);
    expect(transaction.balanceAfter).toBe(380);
  });

  it("rejects a debit that would take balance negative", async () => {
    const userId = new mongoose.Types.ObjectId();
    await applyTransaction(userId, "seed", 100);
    await expect(applyTransaction(userId, "call_debit", -200)).rejects.toThrow(AppError);
    const wallet = await Wallet.findOne({ userId });
    expect(wallet.balance).toBe(100);
  });

  it("rejects a debit against a wallet that doesn't exist", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(applyTransaction(userId, "call_debit", -50)).rejects.toThrow(AppError);
  });

  it("rejects a zero amount", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(applyTransaction(userId, "seed", 0)).rejects.toThrow(AppError);
  });

  it("rejects a non-integer amount", async () => {
    const userId = new mongoose.Types.ObjectId();
    await expect(applyTransaction(userId, "seed", 12.5)).rejects.toThrow(AppError);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- walletService.test.js`
Expected: FAIL — `Cannot find module '../src/services/walletService.js'`

- [ ] **Step 3: Implement**

Create `backend/src/services/walletService.js`:
```js
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { AppError } from "../utils/AppError.js";

export const applyTransaction = async (userId, type, amount, reference = null) => {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new AppError(400, "amount must be a non-zero integer");
  }

  let wallet;
  if (amount < 0) {
    wallet = await Wallet.findOneAndUpdate(
      { userId, balance: { $gte: -amount } },
      { $inc: { balance: amount } },
      { new: true }
    );
    if (!wallet) {
      const exists = await Wallet.exists({ userId });
      if (!exists) throw new AppError(404, "wallet not found");
      throw new AppError(422, "insufficient balance");
    }
  } else {
    wallet = await Wallet.findOneAndUpdate(
      { userId },
      { $inc: { balance: amount } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
  }

  const transaction = await WalletTransaction.create({
    walletId: wallet._id,
    userId,
    type,
    amount,
    balanceAfter: wallet.balance,
    reference,
  });

  return { wallet, transaction };
};
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- walletService.test.js`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add src/services/walletService.js tests/walletService.test.js
git commit -m "feat: add walletService.applyTransaction as sole wallet balance mutator"
```

---

### Task 5: Auth service (hashing, JWT, register, login)

**Files:**
- Create: `backend/src/services/authService.js`
- Test: `backend/tests/authService.test.js`

**Interfaces:**
- Consumes: `AppError` (Task 2), `User`/`ServiceProviderProfile`/`Wallet` models (Task 3).
- Produces:
  - `hashPassword(password: string) => Promise<string>`
  - `comparePassword(password: string, hash: string) => Promise<boolean>`
  - `signToken({ id, role }) => string`
  - `verifyToken(token: string) => { sub: string, role: string, iat: number, exp: number }` (throws on invalid/expired)
  - `registerUser({ email, password, name, role }) => Promise<{ id, email, name, role }>` — role restricted to `"user" | "service_provider"`, throws `AppError(409)` on duplicate email, `AppError(400)` on bad role.
  - `loginUser({ email, password }) => Promise<{ token: string, user: { id, email, name, role } }>` — throws `AppError(401)` on bad credentials.

Requires `JWT_SECRET` env var (set in `tests/setup.js` for tests; must be set in `backend/.env` for the dev server — see Global Constraints).

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/authService.test.js`:
```js
import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import User from "../src/models/User.js";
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
    expect(profile.ratePerMinute).toBe(0);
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- authService.test.js`
Expected: FAIL — `Cannot find module '../src/services/authService.js'`

- [ ] **Step 3: Implement**

Create `backend/src/services/authService.js`:
```js
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Wallet from "../models/Wallet.js";
import { AppError } from "../utils/AppError.js";

const SALT_ROUNDS = 10;
const TOKEN_EXPIRY = "30d";

export const hashPassword = (password) => bcrypt.hash(password, SALT_ROUNDS);

export const comparePassword = (password, hash) => bcrypt.compare(password, hash);

const getJwtSecret = () => {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not defined in environment variables.");
  }
  return process.env.JWT_SECRET;
};

export const signToken = ({ id, role }) =>
  jwt.sign({ sub: id.toString(), role }, getJwtSecret(), { expiresIn: TOKEN_EXPIRY });

export const verifyToken = (token) => jwt.verify(token, getJwtSecret());

const sanitizeUser = (user) => ({
  id: user._id.toString(),
  email: user.email,
  name: user.name,
  role: user.role,
});

export const registerUser = async ({ email, password, name, role }) => {
  if (!["user", "service_provider"].includes(role)) {
    throw new AppError(400, "role must be 'user' or 'service_provider'");
  }

  const normalizedEmail = email.toLowerCase();
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    throw new AppError(409, "email already registered");
  }

  const passwordHash = await hashPassword(password);
  const user = await User.create({ email: normalizedEmail, passwordHash, name, role });

  if (role === "service_provider") {
    await ServiceProviderProfile.create({ userId: user._id });
  }
  await Wallet.create({ userId: user._id });

  return sanitizeUser(user);
};

export const loginUser = async ({ email, password }) => {
  const user = await User.findOne({ email: email.toLowerCase() }).select("+passwordHash");
  if (!user) {
    throw new AppError(401, "invalid credentials");
  }

  const valid = await comparePassword(password, user.passwordHash);
  if (!valid) {
    throw new AppError(401, "invalid credentials");
  }

  const token = signToken({ id: user._id, role: user.role });
  return { token, user: sanitizeUser(user) };
};
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- authService.test.js`
Expected: PASS (11 tests)

- [ ] **Step 5: Commit**

```bash
git add src/services/authService.js tests/authService.test.js
git commit -m "feat: add authService (hashing, JWT, register, login)"
```

---

### Task 6: RBAC middleware

**Files:**
- Create: `backend/src/middlewares/auth.js`
- Test: `backend/tests/authMiddleware.test.js`

**Interfaces:**
- Consumes: `verifyToken`, `signToken` (Task 5), `AppError` (Task 2).
- Produces:
  - `requireAuth(req, res, next)` — on valid `Authorization: Bearer <token>`, sets `req.user = { id, role }` and calls `next()`; otherwise calls `next(new AppError(401, ...))`.
  - `requireRole(...roles: string[])` — returns middleware `(req, res, next)` that calls `next(new AppError(403, ...))` if `req.user.role` is not in `roles`, else `next()`.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/authMiddleware.test.js`:
```js
import { describe, it, expect, beforeEach } from "@jest/globals";
import { requireAuth, requireRole } from "../src/middlewares/auth.js";
import { signToken } from "../src/services/authService.js";
import { AppError } from "../src/utils/AppError.js";

const mockRes = () => ({});

describe("requireAuth", () => {
  let next;
  beforeEach(() => {
    next = (...args) => {
      next.calledWith = args;
    };
  });

  it("attaches req.user on a valid token", () => {
    const token = signToken({ id: "user1", role: "user" });
    const req = { headers: { authorization: `Bearer ${token}` } };
    requireAuth(req, mockRes(), next);
    expect(req.user).toEqual({ id: "user1", role: "user" });
    expect(next.calledWith).toEqual([]);
  });

  it("rejects a missing Authorization header", () => {
    const req = { headers: {} };
    requireAuth(req, mockRes(), next);
    expect(next.calledWith[0]).toBeInstanceOf(AppError);
    expect(next.calledWith[0].status).toBe(401);
  });

  it("rejects a malformed token", () => {
    const req = { headers: { authorization: "Bearer not-a-real-token" } };
    requireAuth(req, mockRes(), next);
    expect(next.calledWith[0]).toBeInstanceOf(AppError);
    expect(next.calledWith[0].status).toBe(401);
  });
});

describe("requireRole", () => {
  let next;
  beforeEach(() => {
    next = (...args) => {
      next.calledWith = args;
    };
  });

  it("allows a matching role through", () => {
    const req = { user: { id: "u1", role: "service_provider" } };
    requireRole("service_provider")(req, mockRes(), next);
    expect(next.calledWith).toEqual([]);
  });

  it("rejects a non-matching role", () => {
    const req = { user: { id: "u1", role: "user" } };
    requireRole("service_provider", "admin")(req, mockRes(), next);
    expect(next.calledWith[0]).toBeInstanceOf(AppError);
    expect(next.calledWith[0].status).toBe(403);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- authMiddleware.test.js`
Expected: FAIL — `Cannot find module '../src/middlewares/auth.js'`

- [ ] **Step 3: Implement**

Create `backend/src/middlewares/auth.js`:
```js
import { verifyToken } from "../services/authService.js";
import { AppError } from "../utils/AppError.js";

export const requireAuth = (req, res, next) => {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");

  if (scheme !== "Bearer" || !token) {
    return next(new AppError(401, "missing or invalid authorization header"));
  }

  try {
    const payload = verifyToken(token);
    req.user = { id: payload.sub, role: payload.role };
    next();
  } catch {
    next(new AppError(401, "invalid or expired token"));
  }
};

export const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new AppError(403, "forbidden"));
    }
    next();
  };
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- authMiddleware.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add src/middlewares/auth.js tests/authMiddleware.test.js
git commit -m "feat: add requireAuth/requireRole RBAC middleware"
```

---

### Task 7: Auth routes (register, login) + Swagger bearer scheme

**Files:**
- Create: `backend/src/controllers/auth.controller.js`
- Create: `backend/src/routes/auth.route.js`
- Modify: `backend/src/config/swagger.js`
- Modify: `backend/src/routes/index.js`

**Interfaces:**
- Consumes: `registerUser`, `loginUser` (Task 5).
- Produces: `POST /api/auth/register`, `POST /api/auth/login`, documented in `/api-docs`. No automated test (per spec, this phase's automated coverage is limited to `walletService`/`authService`) — verified manually with `curl` below.

- [ ] **Step 1: Add the bearer auth security scheme to the Swagger spec**

Modify `backend/src/config/swagger.js` — add a `components` block to the `definition` object:
```js
import swaggerJsdoc from 'swagger-jsdoc';
const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'backend API',
      version: '1.0.0',
      description: 'API documentation for the backend application.',
    },
    servers: [{ url: 'http://localhost:3000', description: 'Development server' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
  },
  apis: ['./src/routes/*.js'],
};
const swaggerSpec = swaggerJsdoc(options);
export default swaggerSpec;
```

- [ ] **Step 2: Create the auth controller**

Create `backend/src/controllers/auth.controller.js`:
```js
import { registerUser, loginUser } from "../services/authService.js";

export const register = async (req, res) => {
  const { email, password, name, role } = req.body;
  const user = await registerUser({ email, password, name, role });
  res.status(201).json({ user });
};

export const login = async (req, res) => {
  const { email, password } = req.body;
  const result = await loginUser({ email, password });
  res.status(200).json(result);
};
```

Note: no try/catch needed — Express 5 forwards rejected promises from async route handlers to the global error middleware automatically.

- [ ] **Step 3: Create the auth routes with Swagger docs**

Create `backend/src/routes/auth.route.js`:
```js
import express from "express";
import { register, login } from "../controllers/auth.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/auth/register:
 *   post:
 *     summary: Register a new user or service provider account
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password, name, role]
 *             properties:
 *               email: { type: string, format: email }
 *               password: { type: string }
 *               name: { type: string }
 *               role: { type: string, enum: [user, service_provider] }
 *     responses:
 *       201:
 *         description: Account created.
 *       400:
 *         description: Validation error (e.g. bad role).
 *       409:
 *         description: Email already registered.
 */
router.post("/register", register);

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Log in with email and password
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string, format: email }
 *               password: { type: string }
 *     responses:
 *       200:
 *         description: Returns a JWT and the user.
 *       401:
 *         description: Invalid credentials.
 */
router.post("/login", login);

export default router;
```

- [ ] **Step 4: Mount the auth router**

Modify `backend/src/routes/index.js`:
```js
import express from "express";
import helloRouter from "./hello.route.js";
import authRouter from "./auth.route.js";

const router = express.Router();

router.use("/hello", helloRouter);
router.use("/auth", authRouter);

export default router;
```

- [ ] **Step 5: Manually verify**

Ensure `backend/.env` has `MONGO_URI` and `JWT_SECRET` set, then:
```bash
npm run dev
```
In another terminal:
```bash
curl -s -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"manual@test.com","password":"password123","name":"Manual Test","role":"user"}'
```
Expected: `201` with `{"user":{"id":"...","email":"manual@test.com","name":"Manual Test","role":"user"}}`

```bash
curl -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"manual@test.com","password":"password123"}'
```
Expected: `200` with `{"token":"...","user":{...}}`

Open `http://localhost:3000/api-docs` and confirm both endpoints appear under the "Auth" tag.

- [ ] **Step 6: Commit**

```bash
git add src/controllers/auth.controller.js src/routes/auth.route.js src/routes/index.js src/config/swagger.js
git commit -m "feat: add /api/auth/register and /api/auth/login"
```

---

### Task 8: Service provider rate endpoint

**Files:**
- Create: `backend/src/controllers/provider.controller.js`
- Create: `backend/src/routes/provider.route.js`
- Modify: `backend/src/routes/index.js`

**Interfaces:**
- Consumes: `requireAuth`, `requireRole` (Task 6), `ServiceProviderProfile` model (Task 3).
- Produces: `PATCH /api/provider/rate`, `requireAuth` + `requireRole('service_provider')`, body `{ ratePerMinute }`, upserts the caller's own profile (scoped by `req.user.id`).

- [ ] **Step 1: Create the provider controller**

Create `backend/src/controllers/provider.controller.js`:
```js
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { AppError } from "../utils/AppError.js";

export const setRate = async (req, res) => {
  const { ratePerMinute } = req.body;

  if (typeof ratePerMinute !== "number" || !Number.isFinite(ratePerMinute) || ratePerMinute < 0) {
    throw new AppError(400, "ratePerMinute must be a non-negative number");
  }

  const profile = await ServiceProviderProfile.findOneAndUpdate(
    { userId: req.user.id },
    { ratePerMinute, updatedAt: new Date() },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  res.status(200).json({ ratePerMinute: profile.ratePerMinute });
};
```

- [ ] **Step 2: Create the provider routes with Swagger docs**

Create `backend/src/routes/provider.route.js`:
```js
import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { setRate } from "../controllers/provider.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/provider/rate:
 *   patch:
 *     summary: Set the authenticated service provider's per-minute call rate
 *     tags: [Provider]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ratePerMinute]
 *             properties:
 *               ratePerMinute: { type: number, minimum: 0 }
 *     responses:
 *       200:
 *         description: Updated rate.
 *       400:
 *         description: Validation error.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.patch("/rate", requireAuth, requireRole("service_provider"), setRate);

export default router;
```

- [ ] **Step 3: Mount the provider router**

Modify `backend/src/routes/index.js`:
```js
import express from "express";
import helloRouter from "./hello.route.js";
import authRouter from "./auth.route.js";
import providerRouter from "./provider.route.js";

const router = express.Router();

router.use("/hello", helloRouter);
router.use("/auth", authRouter);
router.use("/provider", providerRouter);

export default router;
```

- [ ] **Step 4: Manually verify**

With `npm run dev` running:
```bash
curl -s -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"provider1@test.com","password":"password123","name":"Provider One","role":"service_provider"}'

TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"provider1@test.com","password":"password123"}' | jq -r .token)
```

```bash
curl -s -X PATCH http://localhost:3000/api/provider/rate \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"ratePerMinute": 25}'
```
Expected: `200` with `{"ratePerMinute":25}`. Retry without the `Authorization` header and confirm `401`; log in as a `user`-role account and confirm `403`.

- [ ] **Step 5: Commit**

```bash
git add src/controllers/provider.controller.js src/routes/provider.route.js src/routes/index.js
git commit -m "feat: add PATCH /api/provider/rate"
```

---

### Task 9: Seed and topup endpoints (dev-only)

**Files:**
- Create: `backend/src/controllers/seed.controller.js`
- Create: `backend/src/routes/seed.route.js`
- Modify: `backend/src/index.js`

**Interfaces:**
- Consumes: `hashPassword` (Task 5), `applyTransaction` (Task 4), `User`/`ServiceProviderProfile`/`Wallet` models (Task 3), `AppError` (Task 2).
- Produces: `POST /api/seed/user` (upsert by email), `POST /api/seed/topup` (topup by email). Mounted at `/api/seed` only when `NODE_ENV !== "production"`.

- [ ] **Step 1: Create the seed controller**

Create `backend/src/controllers/seed.controller.js`:
```js
import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Wallet from "../models/Wallet.js";
import { hashPassword } from "../services/authService.js";
import { applyTransaction } from "../services/walletService.js";
import { AppError } from "../utils/AppError.js";

const ROLES = ["admin", "user", "service_provider"];

export const seedUser = async (req, res) => {
  const { email, password, name, role, ratePerMinute, initialBalance } = req.body;

  if (!email || !password || !name || !role) {
    throw new AppError(400, "email, password, name, and role are required");
  }
  if (!ROLES.includes(role)) {
    throw new AppError(400, `role must be one of: ${ROLES.join(", ")}`);
  }
  if (initialBalance !== undefined && !Number.isInteger(initialBalance)) {
    throw new AppError(400, "initialBalance must be an integer");
  }

  const normalizedEmail = email.toLowerCase();
  const passwordHash = await hashPassword(password);

  let user = await User.findOne({ email: normalizedEmail });
  let created = false;

  if (user) {
    user.name = name;
    user.role = role;
    user.passwordHash = passwordHash;
    await user.save();
  } else {
    user = await User.create({ email: normalizedEmail, passwordHash, name, role });
    created = true;
  }

  if (role === "service_provider") {
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: user._id },
      { ratePerMinute: ratePerMinute ?? 0 },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }

  let wallet = null;
  if (role === "user" || role === "service_provider") {
    wallet = await Wallet.findOneAndUpdate(
      { userId: user._id },
      {},
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (initialBalance) {
      ({ wallet } = await applyTransaction(user._id, "seed", initialBalance));
    }
  }

  res.status(created ? 201 : 200).json({
    user: { id: user._id, email: user.email, name: user.name, role: user.role },
    wallet: wallet ? { balance: wallet.balance } : null,
  });
};

export const seedTopup = async (req, res) => {
  const { email, amount } = req.body;

  if (!email || !Number.isInteger(amount) || amount === 0) {
    throw new AppError(400, "email and a non-zero integer amount are required");
  }

  const user = await User.findOne({ email: email.toLowerCase() });
  if (!user) {
    throw new AppError(404, "user not found");
  }

  const { wallet, transaction } = await applyTransaction(user._id, "topup", amount);

  res.status(200).json({
    user: { id: user._id, email: user.email },
    wallet: { balance: wallet.balance },
    transaction: {
      id: transaction._id,
      type: transaction.type,
      amount: transaction.amount,
      balanceAfter: transaction.balanceAfter,
    },
  });
};
```

- [ ] **Step 2: Create the seed routes with Swagger docs**

Create `backend/src/routes/seed.route.js`:
```js
import express from "express";
import { seedUser, seedTopup } from "../controllers/seed.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/seed/user:
 *   post:
 *     summary: "[Dev only] Create or upsert a test user, optionally seeding wallet balance"
 *     tags: [Seed (dev only)]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password, name, role]
 *             properties:
 *               email: { type: string, format: email }
 *               password: { type: string }
 *               name: { type: string }
 *               role: { type: string, enum: [admin, user, service_provider] }
 *               ratePerMinute: { type: number, minimum: 0, description: "Only used when role is service_provider" }
 *               initialBalance: { type: integer, description: "Credits to add via the wallet ledger; omit to leave the wallet untouched" }
 *     responses:
 *       200:
 *         description: Existing user updated.
 *       201:
 *         description: New user created.
 *       400:
 *         description: Validation error.
 */
router.post("/user", seedUser);

/**
 * @swagger
 * /api/seed/topup:
 *   post:
 *     summary: "[Dev only] Top up an existing user's wallet by email"
 *     tags: [Seed (dev only)]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, amount]
 *             properties:
 *               email: { type: string, format: email }
 *               amount: { type: integer, description: "Positive integer credits to add" }
 *     responses:
 *       200:
 *         description: Updated wallet balance and the recorded transaction.
 *       400:
 *         description: Validation error.
 *       404:
 *         description: No user with that email.
 */
router.post("/topup", seedTopup);

export default router;
```

- [ ] **Step 3: Mount the seed router only outside production**

Modify `backend/src/index.js` — add the import at the top alongside the other route import, and mount conditionally after the main API routes:
```js
import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import swaggerUi from "swagger-ui-express";

import swaggerSpec from "./config/swagger.js";
import { loadSecrets } from "./config/secrets.js";
import { connectDB } from "./config/database.js";
import appLogger from "./utils/appLogger.js";
import { asciiLogger } from "./utils/asciiLogger.js";
import apiRoutes from "./routes/index.js";
import seedRoutes from "./routes/seed.route.js";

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

  // --- Connect DB and Start Server ---
  try {
    await connectDB();
    app.listen(PORT, () => {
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

- [ ] **Step 4: Manually verify**

With `npm run dev` running (`NODE_ENV` unset or `development`):
```bash
curl -s -X POST http://localhost:3000/api/seed/user \
  -H "Content-Type: application/json" \
  -d '{"email":"seeded@test.com","password":"password123","name":"Seeded User","role":"user","initialBalance":1000}'
```
Expected: `201` with `{"user":{...,"email":"seeded@test.com"},"wallet":{"balance":1000}}`

Run the exact same command again:
Expected: `200` (upsert, not a new user) with `"wallet":{"balance":2000}` (initialBalance is additive through the ledger, per the spec).

```bash
curl -s -X POST http://localhost:3000/api/seed/topup \
  -H "Content-Type: application/json" \
  -d '{"email":"seeded@test.com","amount":500}'
```
Expected: `200` with `"wallet":{"balance":2500}`.

Open `http://localhost:3000/api-docs` and confirm both endpoints appear under "Seed (dev only)".

- [ ] **Step 5: Commit**

```bash
git add src/controllers/seed.controller.js src/routes/seed.route.js src/index.js
git commit -m "feat: add dev-only POST /api/seed/user and /api/seed/topup"
```

---

## Final check

- [ ] Run the full suite once more and push: `npm test` (expect all suites passing — sanity test already removed in Task 1), then from the repo root: `git push`.
