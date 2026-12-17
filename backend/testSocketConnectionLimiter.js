import "dotenv/config";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { io as createClient } from "socket.io-client";

process.env.NODE_ENV = "test";
process.env.SOCKET_RATE_LIMIT_MAX = "3";
process.env.SOCKET_RATE_LIMIT_WINDOW_MS = "400";
process.env.JWT_SECRET ||= "nexusflow-socket-limiter-test-secret-123456";

const { app, httpServer, io } = await import("./src/server.js");
const userId = "6b23dc5a3dfbc0a6aec6ada2";
const token = jwt.sign({ userId, role: "user" }, process.env.JWT_SECRET, { expiresIn: "1h" });

const connect = (baseUrl, auth, headers = {}) => new Promise((resolve, reject) => {
  const socket = createClient(baseUrl, {
    auth,
    extraHeaders: headers,
    reconnection: false,
    timeout: 1500,
  });
  const timer = setTimeout(() => {
    socket.close();
    reject(new Error("Socket attempt timed out"));
  }, 2000);
  socket.once("connect", () => {
    clearTimeout(timer);
    resolve({ socket });
  });
  socket.once("connect_error", (error) => {
    clearTimeout(timer);
    socket.close();
    resolve({ error });
  });
});

let passed = 0;
let failed = 0;
async function test(label, fn) {
  try {
    await fn();
    console.log(`  PASS  ${label}`);
    passed++;
  } catch (error) {
    console.error(`  FAIL  ${label}\n        -> ${error?.message || error}`);
    failed++;
  }
}

let connectedSocket;
try {
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  console.log("\nRunning Socket.IO Connection Attempt Protection Tests\n");

  await test("Repeated connection attempts are limited before JWT authentication", async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await connect(baseUrl, { token: "invalid.jwt.token" }, {
        "X-Forwarded-For": `198.51.100.${attempt + 1}`,
      });
      assert.match(result.error?.message || "", /invalid/i);
    }
    const blocked = await connect(baseUrl, { token });
    assert.match(blocked.error?.message || "", /temporarily limited/i);
  });

  await test("A valid client can connect, disconnect, and reconnect within policy", async () => {
    await new Promise((resolve) => setTimeout(resolve, 450));
    const first = await connect(baseUrl, { token });
    assert.ok(first.socket?.connected);
    connectedSocket = first.socket;
    const serverSocket = io.sockets.sockets.get(first.socket.id);
    assert.ok(serverSocket.rooms.has(`user:${userId}`));
    first.socket.disconnect();

    const second = await connect(baseUrl, { token });
    assert.ok(second.socket?.connected);
    assert.equal(io.sockets.sockets.get(second.socket.id)?.user.userId, userId);
    second.socket.disconnect();
  });

  await test("Socket limiter rejects safely when its shared counter fails", async () => {
    const { createSocketConnectionLimiter } = await import("./src/middleware/socketConnectionLimiter.js");
    const guard = createSocketConnectionLimiter({
      getIp: () => "192.0.2.1",
      increment: async () => { throw new Error("simulated Redis outage"); },
    });
    const result = await new Promise((resolve) => guard({}, (error) => resolve(error)));
    assert.match(result.message, /temporarily unavailable/i);
    assert.equal(result.message.includes("Redis"), false);
  });
} finally {
  connectedSocket?.disconnect();
  await new Promise((resolve) => io.close(resolve));
  if (httpServer.listening) await new Promise((resolve) => httpServer.close(resolve));
}

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
