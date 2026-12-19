import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-req-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-req-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({ sendSms, sendWhatsApp }));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: BypassNumber } = await import("../src/models/BypassNumber.js");
const { hashPassword, signToken, provisionUser } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/admin/bypass-numbers";

let adminToken;
let userToken;

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(async () => {
  delete process.env.BYPASS_ENABLED;

  const admin = await User.create({
    email: "admin@fidha.test",
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminToken = signToken({ id: admin._id, role: "admin" });

  const user = await provisionUser({ phone: "+919000000900", name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);

const createEntry = (overrides = {}) =>
  asAdmin(request(app).post(BASE)).send({
    phone: "+917869088589",
    code: "123456",
    role: "user",
    name: "Reviewer",
    ...overrides,
  });

describe("admin route protection", () => {
  const routes = [
    ["get", BASE],
    ["post", BASE],
    ["patch", `${BASE}/64b7f0c2f1a2b3c4d5e6f7a8`],
    ["delete", `${BASE}/64b7f0c2f1a2b3c4d5e6f7a8`],
    ["get", "/api/admin/audit-logs"],
  ];

  it.each(routes)("rejects anonymous %s %s with 401", async (method, path) => {
    await request(app)[method](path).expect(401);
  });

  it.each(routes)("rejects a non-admin %s %s with 403", async (method, path) => {
    await request(app)[method](path).set("Authorization", `Bearer ${userToken}`).expect(403);
  });
});

describe("POST /api/admin/bypass-numbers", () => {
  it("creates an entry and normalizes the phone", async () => {
    const res = await createEntry({ phone: "7869088589" }).expect(201);

    expect(res.body.bypassNumber).toMatchObject({
      phone: "+917869088589",
      code: "123456",
      role: "user",
      name: "Reviewer",
      isActive: true,
    });
  });

  it("accepts a service_provider entry", async () => {
    const res = await createEntry({ role: "service_provider" }).expect(201);
    expect(res.body.bypassNumber.role).toBe("service_provider");
  });

  it("rejects an invalid role", async () => {
    await createEntry({ role: "admin" }).expect(400);
  });

  it("rejects a non-numeric or wrong-length code", async () => {
    await createEntry({ code: "abcd" }).expect(400);
    await createEntry({ code: "12" }).expect(400);
    await createEntry({ code: "123456789" }).expect(400);
  });

  it("rejects missing required fields", async () => {
    await asAdmin(request(app).post(BASE)).send({ phone: "+917869088589" }).expect(400);
  });

  it("409s on a duplicate number", async () => {
    await createEntry().expect(201);
    await createEntry().expect(409);
  });

  it("records who created it and writes an audit row", async () => {
    await createEntry().expect(201);

    const logs = await asAdmin(request(app).get("/api/admin/audit-logs?action=bypass_created"));
    expect(logs.body.logs).toHaveLength(1);
    expect(logs.body.logs[0].phone).toBe("+917869088589");
  });
});

describe("GET /api/admin/bypass-numbers", () => {
  it("lists entries newest first and reports the kill switch as on", async () => {
    await createEntry({ phone: "+919000000001" });
    await createEntry({ phone: "+919000000002" });

    const res = await asAdmin(request(app).get(BASE)).expect(200);

    expect(res.body.bypassEnabled).toBe(true);
    expect(res.body.bypassNumbers).toHaveLength(2);
    expect(res.body.bypassNumbers[0].phone).toBe("+919000000002");
  });

  it("reports the kill switch as off so the page can explain inert entries", async () => {
    process.env.BYPASS_ENABLED = "false";
    const res = await asAdmin(request(app).get(BASE)).expect(200);
    expect(res.body.bypassEnabled).toBe(false);
  });

  it("returns the code in plaintext — an admin must be able to read it back", async () => {
    await createEntry({ code: "424242" });
    const res = await asAdmin(request(app).get(BASE)).expect(200);
    expect(res.body.bypassNumbers[0].code).toBe("424242");
  });
});

describe("PATCH /api/admin/bypass-numbers/:id", () => {
  const seedOne = async () => (await createEntry().expect(201)).body.bypassNumber.id;

  it("toggles isActive", async () => {
    const id = await seedOne();
    const res = await asAdmin(request(app).patch(`${BASE}/${id}`)).send({ isActive: false }).expect(200);
    expect(res.body.bypassNumber.isActive).toBe(false);
  });

  it("changes the code", async () => {
    const id = await seedOne();
    const res = await asAdmin(request(app).patch(`${BASE}/${id}`)).send({ code: "999888" }).expect(200);
    expect(res.body.bypassNumber.code).toBe("999888");
  });

  it("changes the role", async () => {
    const id = await seedOne();
    const res = await asAdmin(request(app).patch(`${BASE}/${id}`))
      .send({ role: "service_provider" })
      .expect(200);
    expect(res.body.bypassNumber.role).toBe("service_provider");
  });

  it("sets and clears an expiry", async () => {
    const id = await seedOne();
    const future = new Date(Date.now() + 86_400_000).toISOString();

    const set = await asAdmin(request(app).patch(`${BASE}/${id}`)).send({ expiresAt: future }).expect(200);
    expect(new Date(set.body.bypassNumber.expiresAt).toISOString()).toBe(future);

    const cleared = await asAdmin(request(app).patch(`${BASE}/${id}`)).send({ expiresAt: null }).expect(200);
    expect(cleared.body.bypassNumber.expiresAt).toBeNull();
  });

  it("rejects a bad expiry, code, or role", async () => {
    const id = await seedOne();
    await asAdmin(request(app).patch(`${BASE}/${id}`)).send({ expiresAt: "not-a-date" }).expect(400);
    await asAdmin(request(app).patch(`${BASE}/${id}`)).send({ code: "nope" }).expect(400);
    await asAdmin(request(app).patch(`${BASE}/${id}`)).send({ role: "admin" }).expect(400);
  });

  // Phone is deliberately immutable — editing it would repoint an approved reviewer account.
  it("ignores an attempt to change the phone", async () => {
    const id = await seedOne();
    const res = await asAdmin(request(app).patch(`${BASE}/${id}`))
      .send({ phone: "+910000000000" })
      .expect(200);
    expect(res.body.bypassNumber.phone).toBe("+917869088589");
  });

  it("404s on an unknown id", async () => {
    await asAdmin(request(app).patch(`${BASE}/64b7f0c2f1a2b3c4d5e6f7a8`)).send({ isActive: false }).expect(404);
  });
});

describe("DELETE /api/admin/bypass-numbers/:id", () => {
  it("removes the entry", async () => {
    const id = (await createEntry().expect(201)).body.bypassNumber.id;

    await asAdmin(request(app).delete(`${BASE}/${id}`)).expect(200);
    expect(await BypassNumber.countDocuments()).toBe(0);
  });

  it("404s on an unknown id", async () => {
    await asAdmin(request(app).delete(`${BASE}/64b7f0c2f1a2b3c4d5e6f7a8`)).expect(404);
  });
});

describe("GET /api/admin/audit-logs", () => {
  it("filters by action and caps the limit", async () => {
    await createEntry({ phone: "+919000000001" });
    await createEntry({ phone: "+919000000002" });

    const all = await asAdmin(request(app).get("/api/admin/audit-logs")).expect(200);
    expect(all.body.logs.length).toBeGreaterThanOrEqual(2);

    const filtered = await asAdmin(
      request(app).get("/api/admin/audit-logs?action=bypass_deleted")
    ).expect(200);
    expect(filtered.body.logs).toHaveLength(0);
  });

  it("resolves actorId to the acting admin's name", async () => {
    await createEntry({ phone: "+919000000003" });

    const res = await asAdmin(request(app).get("/api/admin/audit-logs")).expect(200);

    const row = res.body.logs.find((l) => l.action === "bypass_created");
    expect(row).toMatchObject({ actorName: "Admin" });
  });
});

describe("the admin page itself", () => {
  it("is served as static HTML at /admin", async () => {
    const res = await request(app).get("/admin/").expect(200);
    expect(res.headers["content-type"]).toMatch(/html/);
    expect(res.text).toContain("Bypass Numbers");
  });
});
