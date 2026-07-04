# WebRTC Calling: Signaling, Presence, TURN/STUN Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Socket.IO signaling layer for audio/video calling — JWT-authenticated sockets, presence tracking, a full call lifecycle (ring/accept/reject/timeout/relay/end) persisted to a `Call` collection, a provider directory endpoint, and a self-hosted TURN/STUN setup with ephemeral backend-issued credentials.

**Architecture:** Socket.IO attaches to the same `http.Server` Express already uses. Two small in-memory modules (`presence.js`, `callRegistry.js`) track live connection/call state; `Call` documents are the durable record Phase 3 billing will read. `turnService.js` issues short-lived HMAC-signed TURN credentials against a self-hosted coturn instance (Docker), so no client ever sees the shared secret.

**Tech Stack:** socket.io (server), socket.io-client (tests only), Node's built-in `http`/`crypto`, coturn (Docker), Jest + mongodb-memory-server (matching Phase 1's test setup).

## Global Constraints

- ES modules throughout — `import`/`export` only.
- Follows the existing routes → controllers pattern; every new REST route gets `@swagger` JSDoc.
- Wallet balance is still only ever touched via `walletService.applyTransaction` (Phase 1) — this phase reads balance for the pre-call guard but never writes it.
- Socket handlers never throw to the global Express error handler — they emit `call:error { code, message }` back to the originating socket instead.
- Two new env vars are required: `TURN_SECRET` and `TURN_HOST`. I cannot edit `backend/.env`/`.env.example` (sandboxed) — add these yourself before Tasks 10/11's manual verification: `TURN_SECRET=<any-random-string>`, `TURN_HOST=localhost` (for local dev).
- This environment has no Docker installed — Task 11's coturn container cannot be started/verified here. The config is written correctly per coturn's documented options; actually running and load-testing it happens on a machine with Docker.

---

## File Structure

New files, under `backend/`:

```
src/models/Call.js
src/realtime/presence.js
src/realtime/callRegistry.js
src/realtime/socketAuth.js
src/realtime/callHandlers.js
src/realtime/index.js
src/services/turnService.js
src/controllers/providers.controller.js
src/controllers/turn.controller.js
src/routes/providers.route.js
src/routes/turn.route.js
tests/callModel.test.js
tests/presence.test.js
tests/callRegistry.test.js
tests/turnService.test.js
tests/socketAuth.test.js
tests/callSocket.test.js
```

New files, under `infra/coturn/` (repo root, not backend-specific):

```
infra/coturn/turnserver.conf
infra/coturn/docker-compose.yml
```

Modified files:

```
backend/package.json    — add socket.io dep, socket.io-client devDep
backend/tests/setup.js  — add RING_TIMEOUT_MS=200 for fast tests
backend/src/index.js    — switch app.listen to http.createServer + initRealtime
backend/src/routes/index.js — mount providers.route.js and turn.route.js
```

---

### Task 1: Dependencies

**Files:**
- Modify: `backend/package.json`

**Interfaces:**
- Produces: `socket.io` available for import in later tasks; `socket.io-client` available in test files.

- [ ] **Step 1: Install dependencies**

Run:
```bash
cd backend
npm install socket.io
npm install -D socket.io-client
```
Expected: `socket.io` under `dependencies`, `socket.io-client` under `devDependencies` in `package.json`.

- [ ] **Step 2: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add socket.io and socket.io-client for call signaling"
```

---

### Task 2: Call model

**Files:**
- Create: `backend/src/models/Call.js`
- Test: `backend/tests/callModel.test.js`

**Interfaces:**
- Produces: `Call` Mongoose model — fields `callerId, providerId, callType (enum: audio/video), status (enum: ringing/accepted/rejected/missed/cancelled/ongoing/ended, default ringing), ratePerMinuteSnapshot, startedAt, endedAt, createdAt`.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/callModel.test.js`:
```js
import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import Call from "../src/models/Call.js";

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("Call", () => {
  it("requires callerId, providerId, callType, and ratePerMinuteSnapshot", async () => {
    await expect(Call.create({})).rejects.toThrow();
  });

  it("defaults status to ringing", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
    });
    expect(call.status).toBe("ringing");
  });

  it("rejects an invalid callType", async () => {
    await expect(
      Call.create({
        callerId: new mongoose.Types.ObjectId(),
        providerId: new mongoose.Types.ObjectId(),
        callType: "telepathy",
        ratePerMinuteSnapshot: 10,
      })
    ).rejects.toThrow();
  });

  it("rejects an invalid status", async () => {
    await expect(
      Call.create({
        callerId: new mongoose.Types.ObjectId(),
        providerId: new mongoose.Types.ObjectId(),
        callType: "audio",
        status: "vibing",
        ratePerMinuteSnapshot: 10,
      })
    ).rejects.toThrow();
  });

  it("stores startedAt and endedAt", async () => {
    const now = new Date();
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "video",
      ratePerMinuteSnapshot: 5,
      status: "ended",
      startedAt: now,
      endedAt: now,
    });
    expect(call.startedAt.getTime()).toBe(now.getTime());
    expect(call.endedAt.getTime()).toBe(now.getTime());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npm test -- callModel.test.js`
Expected: FAIL — `Cannot find module '../src/models/Call.js'`

- [ ] **Step 3: Implement**

Create `backend/src/models/Call.js`:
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
    startedAt: { type: Date },
    endedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

callSchema.index({ callerId: 1, createdAt: -1 });
callSchema.index({ providerId: 1, createdAt: -1 });

export default mongoose.model("Call", callSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- callModel.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add src/models/Call.js tests/callModel.test.js
git commit -m "feat: add Call model"
```

---

### Task 3: Presence tracking

**Files:**
- Create: `backend/src/realtime/presence.js`
- Test: `backend/tests/presence.test.js`

**Interfaces:**
- Produces: `markOnline(userId, socketId)`, `markOffline(userId)`, `isOnline(userId) => boolean`, `getSocketId(userId) => string | undefined`, `clearAll()` (test cleanup only). All userId params accept anything with a `.toString()` (raw string or Mongoose ObjectId) and normalize internally.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/presence.test.js`:
```js
import { describe, it, expect, afterEach } from "@jest/globals";
import { markOnline, markOffline, isOnline, getSocketId, clearAll } from "../src/realtime/presence.js";

afterEach(() => {
  clearAll();
});

describe("presence", () => {
  it("tracks a user as online with their socket id", () => {
    markOnline("user1", "socketA");
    expect(isOnline("user1")).toBe(true);
    expect(getSocketId("user1")).toBe("socketA");
  });

  it("treats an untracked user as offline", () => {
    expect(isOnline("ghost")).toBe(false);
    expect(getSocketId("ghost")).toBeUndefined();
  });

  it("removes a user on markOffline", () => {
    markOnline("user1", "socketA");
    markOffline("user1");
    expect(isOnline("user1")).toBe(false);
  });

  it("normalizes ObjectId-like inputs via toString", () => {
    const fakeObjectId = { toString: () => "abc123" };
    markOnline(fakeObjectId, "socketB");
    expect(isOnline("abc123")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- presence.test.js`
Expected: FAIL — `Cannot find module '../src/realtime/presence.js'`

- [ ] **Step 3: Implement**

Create `backend/src/realtime/presence.js`:
```js
const onlineUsers = new Map();

export const markOnline = (userId, socketId) => {
  onlineUsers.set(userId.toString(), socketId);
};

export const markOffline = (userId) => {
  onlineUsers.delete(userId.toString());
};

export const isOnline = (userId) => onlineUsers.has(userId.toString());

export const getSocketId = (userId) => onlineUsers.get(userId.toString());

export const clearAll = () => {
  onlineUsers.clear();
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- presence.test.js`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add src/realtime/presence.js tests/presence.test.js
git commit -m "feat: add in-memory presence tracking"
```

---

### Task 4: Call registry

**Files:**
- Create: `backend/src/realtime/callRegistry.js`
- Test: `backend/tests/callRegistry.test.js`

**Interfaces:**
- Produces: `registerCall(callId, { callerId, providerId })`, `getCall(callId) => { callerId, providerId, status, timeoutHandle } | undefined`, `removeCall(callId)`, `setTimeoutHandle(callId, handle)`, `setStatus(callId, status)`, `isUserBusy(userId) => boolean`, `findCallByUser(userId) => { callId, entry } | undefined`, `clearAll()` (test cleanup only).

- [ ] **Step 1: Write the failing test**

Create `backend/tests/callRegistry.test.js`:
```js
import { describe, it, expect, afterEach } from "@jest/globals";
import {
  registerCall,
  getCall,
  removeCall,
  setTimeoutHandle,
  setStatus,
  isUserBusy,
  findCallByUser,
  clearAll,
} from "../src/realtime/callRegistry.js";

afterEach(() => {
  clearAll();
});

describe("callRegistry", () => {
  it("registers a call with ringing status and no timeout handle", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    expect(getCall("call1")).toEqual({
      callerId: "u1",
      providerId: "u2",
      status: "ringing",
      timeoutHandle: null,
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

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- callRegistry.test.js`
Expected: FAIL — `Cannot find module '../src/realtime/callRegistry.js'`

- [ ] **Step 3: Implement**

Create `backend/src/realtime/callRegistry.js`:
```js
const activeCalls = new Map();

export const registerCall = (callId, { callerId, providerId }) => {
  activeCalls.set(callId, {
    callerId: callerId.toString(),
    providerId: providerId.toString(),
    status: "ringing",
    timeoutHandle: null,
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

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- callRegistry.test.js`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add src/realtime/callRegistry.js tests/callRegistry.test.js
git commit -m "feat: add in-memory call registry for live signaling state"
```

---

### Task 5: TURN credential service

**Files:**
- Create: `backend/src/services/turnService.js`
- Test: `backend/tests/turnService.test.js`

**Interfaces:**
- Produces: `generateTurnCredentials(userId, ttlSeconds = 3600) => { iceServers: [{ urls }, { urls, username, credential }], ttl }`. Reads `TURN_SECRET` (throws if unset) and `TURN_HOST` (defaults to `"localhost"`) from `process.env`.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/turnService.test.js`:
```js
import { describe, it, expect, beforeAll } from "@jest/globals";
import crypto from "node:crypto";
import { generateTurnCredentials } from "../src/services/turnService.js";

beforeAll(() => {
  process.env.TURN_SECRET = "test-turn-secret";
  process.env.TURN_HOST = "turn.test.local";
});

describe("generateTurnCredentials", () => {
  it("returns a STUN and TURN ice server with a valid HMAC credential", () => {
    const result = generateTurnCredentials("user123", 60);
    expect(result.ttl).toBe(60);
    expect(result.iceServers).toHaveLength(2);

    const [stun, turn] = result.iceServers;
    expect(stun.urls).toBe("stun:turn.test.local:3478");
    expect(turn.urls).toBe("turn:turn.test.local:3478");
    expect(turn.username).toContain(":user123");

    const expectedCredential = crypto
      .createHmac("sha1", "test-turn-secret")
      .update(turn.username)
      .digest("base64");
    expect(turn.credential).toBe(expectedCredential);
  });

  it("embeds a username timestamp matching the configured TTL", () => {
    const before = Math.floor(Date.now() / 1000);
    const result = generateTurnCredentials("user123", 120);
    const after = Math.floor(Date.now() / 1000);
    const [, turn] = result.iceServers;
    const embeddedExpiry = parseInt(turn.username.split(":")[0], 10);
    expect(embeddedExpiry).toBeGreaterThanOrEqual(before + 120);
    expect(embeddedExpiry).toBeLessThanOrEqual(after + 120);
  });

  it("throws if TURN_SECRET is not set", () => {
    const original = process.env.TURN_SECRET;
    delete process.env.TURN_SECRET;
    expect(() => generateTurnCredentials("user123")).toThrow();
    process.env.TURN_SECRET = original;
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- turnService.test.js`
Expected: FAIL — `Cannot find module '../src/services/turnService.js'`

- [ ] **Step 3: Implement**

Create `backend/src/services/turnService.js`:
```js
import crypto from "node:crypto";

const DEFAULT_TTL_SECONDS = 3600;

const getTurnSecret = () => {
  if (!process.env.TURN_SECRET) {
    throw new Error("TURN_SECRET is not defined in environment variables.");
  }
  return process.env.TURN_SECRET;
};

const getTurnHost = () => process.env.TURN_HOST || "localhost";

export const generateTurnCredentials = (userId, ttlSeconds = DEFAULT_TTL_SECONDS) => {
  const secret = getTurnSecret();
  const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
  const username = `${expiry}:${userId}`;
  const credential = crypto.createHmac("sha1", secret).update(username).digest("base64");
  const host = getTurnHost();

  return {
    iceServers: [
      { urls: `stun:${host}:3478` },
      { urls: `turn:${host}:3478`, username, credential },
    ],
    ttl: ttlSeconds,
  };
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- turnService.test.js`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/services/turnService.js tests/turnService.test.js
git commit -m "feat: add ephemeral TURN credential generation"
```

---

### Task 6: Socket auth middleware

**Files:**
- Create: `backend/src/realtime/socketAuth.js`
- Test: `backend/tests/socketAuth.test.js`

**Interfaces:**
- Consumes: `verifyToken` (Phase 1's `authService`).
- Produces: `socketAuthMiddleware(socket, next)` — on a valid `socket.handshake.auth.token`, sets `socket.data.user = { id, role }` and calls `next()`; otherwise calls `next(new Error(...))`.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/socketAuth.test.js`:
```js
import { describe, it, expect } from "@jest/globals";
import { socketAuthMiddleware } from "../src/realtime/socketAuth.js";
import { signToken } from "../src/services/authService.js";

const mockSocket = (token) => ({
  handshake: { auth: { token } },
  data: {},
});

describe("socketAuthMiddleware", () => {
  it("attaches socket.data.user on a valid token", () => {
    const token = signToken({ id: "user1", role: "user" });
    const socket = mockSocket(token);
    let error;
    socketAuthMiddleware(socket, (err) => {
      error = err;
    });
    expect(error).toBeUndefined();
    expect(socket.data.user).toEqual({ id: "user1", role: "user" });
  });

  it("rejects a missing token", () => {
    const socket = mockSocket(undefined);
    let error;
    socketAuthMiddleware(socket, (err) => {
      error = err;
    });
    expect(error).toBeInstanceOf(Error);
  });

  it("rejects an invalid token", () => {
    const socket = mockSocket("not-a-real-token");
    let error;
    socketAuthMiddleware(socket, (err) => {
      error = err;
    });
    expect(error).toBeInstanceOf(Error);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- socketAuth.test.js`
Expected: FAIL — `Cannot find module '../src/realtime/socketAuth.js'`

- [ ] **Step 3: Implement**

Create `backend/src/realtime/socketAuth.js`:
```js
import { verifyToken } from "../services/authService.js";

export const socketAuthMiddleware = (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error("missing auth token"));
  }
  try {
    const payload = verifyToken(token);
    socket.data.user = { id: payload.sub, role: payload.role };
    next();
  } catch {
    next(new Error("invalid or expired token"));
  }
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- socketAuth.test.js`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add src/realtime/socketAuth.js tests/socketAuth.test.js
git commit -m "feat: add JWT auth middleware for socket connections"
```

---

### Task 7: Call signaling handlers + full lifecycle tests

This is the core deliverable — everything from Tasks 2–6 comes together here, exercised through a real (test-only) Socket.IO server.

**Files:**
- Create: `backend/src/realtime/callHandlers.js`
- Create: `backend/src/realtime/index.js`
- Modify: `backend/tests/setup.js`
- Test: `backend/tests/callSocket.test.js`

**Interfaces:**
- Consumes: `Call` (Task 2), `presence.isOnline/getSocketId` (Task 3), `callRegistry.*` (Task 4), `socketAuthMiddleware` (Task 6), `ServiceProviderProfile`/`Wallet`/`User` (Phase 1).
- Produces:
  - `registerCallHandlers(io, socket)` — attaches all `call:*` listeners to a connected, authenticated socket.
  - `initRealtime(httpServer) => Server` — creates a Socket.IO server on `httpServer`, wires auth middleware, presence tracking, and `registerCallHandlers` for every connection. This is what Task 8 plugs into the real app.

- [ ] **Step 1: Add a fast ring-timeout for tests**

Modify `backend/tests/setup.js` — add one line:
```js
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-do-not-use-in-production";
process.env.RING_TIMEOUT_MS = "200";
```

- [ ] **Step 2: Write the failing tests**

Create `backend/tests/callSocket.test.js`:
```js
import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import http from "node:http";
import { Server } from "socket.io";
import { io as ioClient } from "socket.io-client";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import { socketAuthMiddleware } from "../src/realtime/socketAuth.js";
import { registerCallHandlers } from "../src/realtime/callHandlers.js";
import { markOnline, markOffline, clearAll as clearPresence } from "../src/realtime/presence.js";
import { clearAll as clearRegistry } from "../src/realtime/callRegistry.js";
import { registerUser, signToken } from "../src/services/authService.js";
import { applyTransaction } from "../src/services/walletService.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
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
  await connectTestDb();
  await startServer();
});

afterEach(async () => {
  await clearTestDb();
  clearPresence();
  clearRegistry();
});

afterAll(async () => {
  await stopServer();
  await closeTestDb();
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

describe("call signaling", () => {
  it("completes the full happy path: initiate -> ring -> accept -> offer/answer/ice -> end", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });

    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;
    expect(ring.callerId).toBe(caller.id);
    expect(ring.callType).toBe("audio");

    const acceptedCallerPromise = waitFor(callerClient, "call:accepted");
    const acceptedProviderPromise = waitFor(providerClient, "call:accepted");
    providerClient.emit("call:accept", { callId: ring.callId });
    await acceptedCallerPromise;
    await acceptedProviderPromise;

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("ongoing");
    expect(call.startedAt).not.toBeNull();

    const offerReceived = waitFor(providerClient, "call:offer");
    callerClient.emit("call:offer", { callId: ring.callId, payload: { sdp: "fake-offer" } });
    const offerEvent = await offerReceived;
    expect(offerEvent.payload.sdp).toBe("fake-offer");

    const answerReceived = waitFor(callerClient, "call:answer");
    providerClient.emit("call:answer", { callId: ring.callId, payload: { sdp: "fake-answer" } });
    const answerEvent = await answerReceived;
    expect(answerEvent.payload.sdp).toBe("fake-answer");

    const iceReceived = waitFor(providerClient, "call:ice-candidate");
    callerClient.emit("call:ice-candidate", { callId: ring.callId, payload: { candidate: "fake" } });
    await iceReceived;

    const endedPromise = waitFor(providerClient, "call:ended");
    callerClient.emit("call:end", { callId: ring.callId });
    await endedPromise;

    const endedCall = await Call.findById(ring.callId);
    expect(endedCall.status).toBe("ended");
    expect(endedCall.endedAt).not.toBeNull();

    callerClient.close();
    providerClient.close();
  });

  it("rejects a call", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "video" });
    const ring = await ringPromise;

    const rejectedPromise = waitFor(callerClient, "call:rejected");
    providerClient.emit("call:reject", { callId: ring.callId });
    await rejectedPromise;

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("rejected");

    callerClient.close();
    providerClient.close();
  });

  it("errors with provider_offline when the target has no active socket", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("provider_offline");

    callerClient.close();
  });

  it("errors with not_found for a nonexistent or non-provider target", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const otherUser = await makeUser("user", {});
    const callerClient = await connectClient(caller.token);
    const otherClient = await connectClient(otherUser.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:initiate", { providerId: otherUser.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("not_found");

    callerClient.close();
    otherClient.close();
  });

  it("errors with insufficient_balance when the caller can't afford one minute", async () => {
    const caller = await makeUser("user", { balance: 5 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("insufficient_balance");

    callerClient.close();
    providerClient.close();
  });

  it("errors with busy when the provider is already in a call", async () => {
    const caller1 = await makeUser("user", { balance: 1000 });
    const caller2 = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const caller1Client = await connectClient(caller1.token);
    const caller2Client = await connectClient(caller2.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    caller1Client.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    await ringPromise;

    const errorPromise = waitFor(caller2Client, "call:error");
    caller2Client.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("busy");

    caller1Client.close();
    caller2Client.close();
    providerClient.close();
  });

  it("times out an unanswered ring as missed", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;

    const missed = await waitFor(callerClient, "call:missed");
    expect(missed.callId).toBe(ring.callId);

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("missed");

    callerClient.close();
    providerClient.close();
  });

  it("cleans up and notifies the peer when the provider disconnects mid-call", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;

    const acceptedPromise = waitFor(callerClient, "call:accepted");
    providerClient.emit("call:accept", { callId: ring.callId });
    await acceptedPromise;

    const endedPromise = waitFor(callerClient, "call:ended");
    providerClient.close();
    await endedPromise;

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("ended");

    callerClient.close();
  });

  it("notifies the provider as cancelled when the caller disconnects while ringing", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;

    const cancelledPromise = waitFor(providerClient, "call:cancelled");
    callerClient.close();
    await cancelledPromise;

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("cancelled");

    providerClient.close();
  });

  it("rejects relay events referencing an unknown callId", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const callerClient = await connectClient(caller.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:offer", { callId: "000000000000000000000000", payload: {} });
    const error = await errorPromise;
    expect(error.code).toBe("not_found");

    callerClient.close();
  });

  it("rejects a relay event from a socket that isn't a participant of that call", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const eavesdropper = await makeUser("user", { balance: 1000 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);
    const eavesdropperClient = await connectClient(eavesdropper.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;

    const errorPromise = waitFor(eavesdropperClient, "call:error");
    eavesdropperClient.emit("call:offer", { callId: ring.callId, payload: {} });
    const error = await errorPromise;
    expect(error.code).toBe("forbidden");

    callerClient.close();
    providerClient.close();
    eavesdropperClient.close();
  });

  it("rejects initiating a call with yourself as the provider", async () => {
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const providerClient = await connectClient(provider.token);

    const errorPromise = waitFor(providerClient, "call:error");
    providerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("invalid_payload");

    providerClient.close();
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm test -- callSocket.test.js`
Expected: FAIL — `Cannot find module '../src/realtime/callHandlers.js'`

- [ ] **Step 4: Implement the call handlers**

Create `backend/src/realtime/callHandlers.js`:
```js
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
  setStatus,
  isUserBusy,
  findCallByUser,
} from "./callRegistry.js";

const RING_TIMEOUT_MS = Number(process.env.RING_TIMEOUT_MS) || 30_000;

const emitError = (socket, code, message) => {
  socket.emit("call:error", { code, message });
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
    await Call.findByIdAndUpdate(callId, { status: "ongoing", startedAt: new Date() });

    io.to(getSocketId(entry.callerId)).emit("call:accepted", { callId });
    io.to(getSocketId(entry.providerId)).emit("call:accepted", { callId });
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

    clearTimeout(entry.timeoutHandle);
    await Call.findByIdAndUpdate(callId, { status: "ended", endedAt: new Date() });

    const otherUserId = entry.callerId === userId ? entry.providerId : entry.callerId;
    io.to(getSocketId(otherUserId)).emit("call:ended", { callId });
    removeCall(callId);
  });

  socket.on("disconnect", async () => {
    const found = findCallByUser(userId);
    if (!found) return;

    const { callId, entry } = found;
    clearTimeout(entry.timeoutHandle);
    const otherUserId = entry.callerId === userId ? entry.providerId : entry.callerId;

    if (entry.status === "ringing") {
      const isCaller = entry.callerId === userId;
      await Call.findByIdAndUpdate(callId, { status: isCaller ? "cancelled" : "missed" });
      io.to(getSocketId(otherUserId)).emit(isCaller ? "call:cancelled" : "call:missed", { callId });
    } else {
      await Call.findByIdAndUpdate(callId, { status: "ended", endedAt: new Date() });
      io.to(getSocketId(otherUserId)).emit("call:ended", { callId });
    }

    removeCall(callId);
  });
};
```

- [ ] **Step 5: Implement the realtime server factory**

Create `backend/src/realtime/index.js`:
```js
import { Server } from "socket.io";
import { socketAuthMiddleware } from "./socketAuth.js";
import { markOnline, markOffline } from "./presence.js";
import { registerCallHandlers } from "./callHandlers.js";
import appLogger from "../utils/appLogger.js";

export const initRealtime = (httpServer) => {
  const io = new Server(httpServer, {
    cors: { origin: "*" },
  });

  io.use(socketAuthMiddleware);

  io.on("connection", (socket) => {
    const userId = socket.data.user.id;
    markOnline(userId, socket.id);
    appLogger.info(`Socket connected: user ${userId}`, "REALTIME");

    registerCallHandlers(io, socket);

    socket.on("disconnect", () => {
      markOffline(userId);
      appLogger.info(`Socket disconnected: user ${userId}`, "REALTIME");
    });
  });

  return io;
};
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npm test -- callSocket.test.js`
Expected: PASS (11 tests). This test file makes real network connections on localhost — if it hangs instead of failing, check that no previous test run left a server listening on the same port (each test run picks a fresh ephemeral port via `listen(0, ...)`, so this should not happen, but a stuck previous Jest process is the usual cause).

- [ ] **Step 7: Commit**

```bash
git add src/realtime/callHandlers.js src/realtime/index.js tests/callSocket.test.js tests/setup.js
git commit -m "feat: add call signaling lifecycle (ring/accept/reject/relay/end) with full test coverage"
```

---

### Task 8: Wire Socket.IO into the running server

**Files:**
- Modify: `backend/src/index.js`

**Interfaces:**
- Consumes: `initRealtime` (Task 7).

- [ ] **Step 1: Switch from `app.listen` to `http.createServer` + `initRealtime`**

Modify `backend/src/index.js` in full:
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

  // --- Connect DB and Start Server ---
  try {
    await connectDB();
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

- [ ] **Step 2: Manually verify the server still boots and sockets connect**

Start the dev server against a reachable Mongo (real or a throwaway `mongodb-memory-server` instance, same approach as Phase 1's manual verification):
```bash
npm run dev
```
Confirm the usual "Server listening" / "API documentation available" log lines still appear, and `curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api-docs/` returns `200`.

Then, from the `backend` directory, run a throwaway connection check (register a user first via `/api/seed/user`, get a token via `/api/auth/login`, then):
```bash
node -e "
const { io } = require('socket.io-client');
const socket = io('http://localhost:3000', { auth: { token: process.argv[1] } });
socket.on('connect', () => { console.log('connected:', socket.id); process.exit(0); });
socket.on('connect_error', (e) => { console.error('connect_error:', e.message); process.exit(1); });
setTimeout(() => { console.error('timed out'); process.exit(1); }, 5000);
" "$TOKEN"
```
Expected: `connected: <socket id>` printed, exit code 0. Check the server log for `Socket connected: user <id>` from `appLogger`.

- [ ] **Step 3: Commit**

```bash
git add src/index.js
git commit -m "feat: wire Socket.IO signaling server into the running app"
```

---

### Task 9: Provider directory endpoint

**Files:**
- Create: `backend/src/controllers/providers.controller.js`
- Create: `backend/src/routes/providers.route.js`
- Modify: `backend/src/routes/index.js`

**Interfaces:**
- Consumes: `isOnline` (Task 3), `User`/`ServiceProviderProfile` (Phase 1).
- Produces: `GET /api/providers`, `requireAuth` only, returns `{ providers: [{ id, name, ratePerMinute, online }] }`.

- [ ] **Step 1: Create the controller**

Create `backend/src/controllers/providers.controller.js`:
```js
import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { isOnline } from "../realtime/presence.js";

export const listProviders = async (req, res) => {
  const providers = await User.find({ role: "service_provider" });
  const profiles = await ServiceProviderProfile.find({
    userId: { $in: providers.map((p) => p._id) },
  });
  const rateByUserId = new Map(profiles.map((p) => [p.userId.toString(), p.ratePerMinute]));

  const result = providers.map((p) => ({
    id: p._id.toString(),
    name: p.name,
    ratePerMinute: rateByUserId.get(p._id.toString()) ?? 0,
    online: isOnline(p._id.toString()),
  }));

  res.status(200).json({ providers: result });
};
```

- [ ] **Step 2: Create the route with Swagger docs**

Create `backend/src/routes/providers.route.js`:
```js
import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { listProviders } from "../controllers/providers.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/providers:
 *   get:
 *     summary: List all service providers with their rate and online status
 *     tags: [Providers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of providers.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/", requireAuth, listProviders);

export default router;
```

- [ ] **Step 3: Mount the route**

Modify `backend/src/routes/index.js`:
```js
import express from "express";
import helloRouter from "./hello.route.js";
import authRouter from "./auth.route.js";
import providerRouter from "./provider.route.js";
import providersRouter from "./providers.route.js";

const router = express.Router();

router.use("/hello", helloRouter);
router.use("/auth", authRouter);
router.use("/provider", providerRouter);
router.use("/providers", providersRouter);

export default router;
```

- [ ] **Step 4: Manually verify**

With `npm run dev` running and a valid `$TOKEN` (any role):
```bash
curl -s http://localhost:3000/api/providers -H "Authorization: Bearer $TOKEN"
```
Expected: `{"providers":[{"id":"...","name":"...","ratePerMinute":10,"online":true}, ...]}` — `online` should read `true` for a provider with an active socket connection (from Task 8's manual check) and `false` otherwise.

- [ ] **Step 5: Commit**

```bash
git add src/controllers/providers.controller.js src/routes/providers.route.js src/routes/index.js
git commit -m "feat: add GET /api/providers directory endpoint"
```

---

### Task 10: TURN credentials endpoint

**Files:**
- Create: `backend/src/controllers/turn.controller.js`
- Create: `backend/src/routes/turn.route.js`
- Modify: `backend/src/routes/index.js`

**Interfaces:**
- Consumes: `generateTurnCredentials` (Task 5).
- Produces: `GET /api/turn-credentials`, `requireAuth` only, returns `{ iceServers, ttl }`.

- [ ] **Step 1: Create the controller**

Create `backend/src/controllers/turn.controller.js`:
```js
import { generateTurnCredentials } from "../services/turnService.js";

export const getTurnCredentials = (req, res) => {
  const credentials = generateTurnCredentials(req.user.id);
  res.status(200).json(credentials);
};
```

- [ ] **Step 2: Create the route with Swagger docs**

Create `backend/src/routes/turn.route.js`:
```js
import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { getTurnCredentials } from "../controllers/turn.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/turn-credentials:
 *   get:
 *     summary: Get ephemeral STUN/TURN ICE server credentials for WebRTC
 *     tags: [Calling]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: ICE server configuration with a time-limited TURN credential.
 *       401:
 *         description: Missing or invalid token.
 *       500:
 *         description: TURN_SECRET not configured on the server.
 */
router.get("/", requireAuth, getTurnCredentials);

export default router;
```

- [ ] **Step 3: Mount the route**

Modify `backend/src/routes/index.js`:
```js
import express from "express";
import helloRouter from "./hello.route.js";
import authRouter from "./auth.route.js";
import providerRouter from "./provider.route.js";
import providersRouter from "./providers.route.js";
import turnRouter from "./turn.route.js";

const router = express.Router();

router.use("/hello", helloRouter);
router.use("/auth", authRouter);
router.use("/provider", providerRouter);
router.use("/providers", providersRouter);
router.use("/turn-credentials", turnRouter);

export default router;
```

- [ ] **Step 4: Manually verify**

Requires `TURN_SECRET` set in `backend/.env` (add it yourself — see Global Constraints). With `npm run dev` running and a valid `$TOKEN`:
```bash
curl -s http://localhost:3000/api/turn-credentials -H "Authorization: Bearer $TOKEN"
```
Expected: `{"iceServers":[{"urls":"stun:localhost:3478"},{"urls":"turn:localhost:3478","username":"...","credential":"..."}],"ttl":3600}`. Without `TURN_SECRET` set, expect a `500` with the global error handler's shape.

- [ ] **Step 5: Commit**

```bash
git add src/controllers/turn.controller.js src/routes/turn.route.js src/routes/index.js
git commit -m "feat: add GET /api/turn-credentials endpoint"
```

---

### Task 11: coturn TURN/STUN server (Docker)

**Files:**
- Create: `infra/coturn/turnserver.conf`
- Create: `infra/coturn/docker-compose.yml`

**Interfaces:**
- Produces: a runnable coturn container providing STUN/TURN service on port 3478, authenticating any username/credential pair generated by Task 5's `generateTurnCredentials` (same shared secret).

- [ ] **Step 1: Create the coturn config**

Create `infra/coturn/turnserver.conf`:
```
listening-port=3478
tls-listening-port=5349
min-port=49160
max-port=49200
use-auth-secret
static-auth-secret=REPLACE_WITH_TURN_SECRET_VALUE
realm=fidha.local
no-cli
no-tlsv1
no-tlsv1_1
```

`static-auth-secret` must exactly match the backend's `TURN_SECRET` env var — coturn validates any username/credential pair whose credential is `HMAC-SHA1(secret, username)`, and this is the secret half of that check. Replace `REPLACE_WITH_TURN_SECRET_VALUE` with your actual `TURN_SECRET` before starting the container.

- [ ] **Step 2: Create the Docker Compose file**

Create `infra/coturn/docker-compose.yml`:
```yaml
services:
  coturn:
    image: coturn/coturn:4.6
    container_name: fidha-coturn
    restart: unless-stopped
    ports:
      - "3478:3478/udp"
      - "3478:3478/tcp"
      - "5349:5349/udp"
      - "5349:5349/tcp"
      - "49160-49200:49160-49200/udp"
    volumes:
      - ./turnserver.conf:/etc/coturn/turnserver.conf:ro
    command: ["-c", "/etc/coturn/turnserver.conf"]
```

- [ ] **Step 3: Manually verify (requires Docker — not available in this environment)**

On a machine with Docker installed:
```bash
cd infra/coturn
docker compose up -d
docker compose logs -f
```
Expected: log output showing coturn started and listening on 3478. Then verify STUN reachability with any STUN client (e.g. `stunclient` from the `stuntman` package, or a browser WebRTC trickle-ICE tester pointed at `stun:localhost:3478`).

- [ ] **Step 4: Commit**

```bash
git add infra/coturn/turnserver.conf infra/coturn/docker-compose.yml
git commit -m "feat: add self-hosted coturn TURN/STUN server config"
```

---

## Final check

- [ ] Run the full suite: `cd backend && npm test` (expect all suites passing, including the new callSocket, callModel, presence, callRegistry, turnService, socketAuth suites alongside Phase 1's).
- [ ] From the repo root: `git push`.
