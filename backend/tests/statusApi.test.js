import { describe, it, expect, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestDb, closeTestDb } from "./helpers/testDb.js";
import { createApp } from "../src/app.js";

// GET / is the deploy health check: it must fail (503) while Mongo is unreachable, so a
// release that can't reach its database gets rolled back instead of marked healthy.
describe("GET /", () => {
  const app = createApp();
  afterAll(closeTestDb);

  it("reports degraded with 503 before the database is connected", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: "degraded", database: "disconnected" });
  });

  it("reports ok with 200 once the database is connected", async () => {
    await connectTestDb();
    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "ok", database: "connected", docs: "/api-docs" });
    expect(typeof res.body.uptimeSeconds).toBe("number");
  });
});
