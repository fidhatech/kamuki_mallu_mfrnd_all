import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import http from "node:http";
import mongoose from "mongoose";
import { io as ioClient } from "socket.io-client";
import { initRealtime } from "../src/realtime/index.js";
import { announceCreatorsChanged, CREATORS_CHANGED } from "../src/realtime/discoveryEvents.js";
import { clearAll as clearPresence } from "../src/realtime/presence.js";
import { signToken } from "../src/services/authService.js";

let httpServer;
let io;
let port;

const openClients = [];

const connect = (role) =>
  new Promise((resolve, reject) => {
    const id = new mongoose.Types.ObjectId().toString();
    const client = ioClient(`http://localhost:${port}`, {
      auth: { token: signToken({ id, role }) },
      forceNew: true,
    });
    openClients.push(client);
    client.on("connect", () => resolve({ id, client }));
    client.on("connect_error", reject);
  });

/** Every `creators:changed` a client receives, in order. */
const record = (client) => {
  const seen = [];
  client.on(CREATORS_CHANGED, (payload) => seen.push(payload.creatorId));
  return seen;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

beforeAll(
  () =>
    new Promise((resolve) => {
      httpServer = http.createServer();
      io = initRealtime(httpServer);
      httpServer.listen(0, () => {
        port = httpServer.address().port;
        resolve();
      });
    })
);

afterEach(() => {
  for (const client of openClients.splice(0)) client.close();
  clearPresence();
});

afterAll(
  () =>
    new Promise((resolve) => {
      io.close();
      httpServer.close(() => resolve());
    })
);

describe("creators:changed", () => {
  it("tells users when a creator comes online and when they go offline", async () => {
    const { client: user } = await connect("user");
    const seen = record(user);

    const creator = await connect("service_provider");
    await settle();
    expect(seen).toEqual([creator.id]);

    creator.client.close();
    await settle();
    expect(seen).toEqual([creator.id, creator.id]);
  });

  it("goes to users only, not to other creators", async () => {
    const { client: watcher } = await connect("service_provider");
    const seen = record(watcher);

    await connect("service_provider");
    announceCreatorsChanged("someone");
    await settle();
    expect(seen).toEqual([]);
  });

  it("does not fire when a user connects", async () => {
    const { client: user } = await connect("user");
    const seen = record(user);

    await connect("user");
    await settle();
    expect(seen).toEqual([]);
  });
});
