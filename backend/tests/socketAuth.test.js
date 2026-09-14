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
