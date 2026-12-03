/**
 * testSocketSecurity.js — NexusFlow Socket.IO Authentication & Alert Isolation Test Suite
 *
 * Usage (from backend/ folder):
 *   node testSocketSecurity.js
 *
 * Self-contained: starts the real Express + Socket.IO server (`httpServer`, `io`)
 * on an ephemeral local port and stubs Mongoose persistence calls in-process so it
 * can run deterministically without mutating live MongoDB data.
 */

import "dotenv/config";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import axios from "axios";
import { io as createClient } from "socket.io-client";
import mongoose from "mongoose";

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "nexusflow-test-secret-do-not-use-in-prod";
}

const { app, httpServer, io } = await import("./src/server.js");
const { default: Alert } = await import("./src/models/Alert.js");
const { default: Workflow } = await import("./src/models/Workflow.js");
const { default: executeAction } = await import("./src/services/actionExecutor.js");
const { default: evaluateWorkflows } = await import("./src/services/workflowEvaluator.js");
const { getAllowedOrigins } = await import("./src/config/cors.js");

const JWT_SECRET = process.env.JWT_SECRET;

const USER_A_ID = new mongoose.Types.ObjectId().toString();
const USER_B_ID = new mongoose.Types.ObjectId().toString();

const tokenUserA = jwt.sign({ userId: USER_A_ID, role: "user" }, JWT_SECRET, { expiresIn: "1h" });
const tokenUserB = jwt.sign({ userId: USER_B_ID, role: "user" }, JWT_SECRET, { expiresIn: "1h" });
const expiredToken = jwt.sign({ userId: USER_A_ID, role: "user" }, JWT_SECRET, { expiresIn: "-10s" });
const missingUserIdToken = jwt.sign({ role: "user" }, JWT_SECRET, { expiresIn: "1h" });

let passed = 0;
let failed = 0;

function pass(label) {
  console.log(`  PASS  ${label}`);
  passed++;
}

function fail(label, err) {
  console.error(`  FAIL  ${label}`);
  console.error(`        -> ${err?.message || err}`);
  failed++;
}

async function runTest(label, fn) {
  try {
    await fn();
    pass(label);
  } catch (err) {
    fail(label, err);
  }
}

function connectSocket(url, auth, extraOptions = {}) {
  return new Promise((resolve, reject) => {
    const socket = createClient(url, {
      auth,
      reconnection: false,
      timeout: 3000,
      ...extraOptions,
    });

    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("Timed out waiting for socket connection result"));
    }, 3500);

    socket.on("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });

    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });
  });
}

function expectRejection(url, auth) {
  return new Promise((resolve, reject) => {
    const socket = createClient(url, {
      auth,
      reconnection: false,
      timeout: 3000,
    });

    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("Timed out waiting for connect_error"));
    }, 3500);

    socket.on("connect", () => {
      clearTimeout(timer);
      socket.close();
      reject(new Error("Expected connection rejection, but socket connected"));
    });

    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      socket.close();
      resolve(err);
    });
  });
}

function waitForEvent(socket, eventName, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for event "${eventName}"`));
    }, timeoutMs);

    const handler = (payload) => {
      clearTimeout(timer);
      resolve(payload);
    };

    socket.once(eventName, handler);
  });
}

function expectNoEvent(socket, eventName, durationMs = 400) {
  return new Promise((resolve, reject) => {
    const handler = (payload) => {
      clearTimeout(timer);
      reject(new Error(`Unexpected "${eventName}" event received: ${JSON.stringify(payload)}`));
    };

    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      resolve();
    }, durationMs);

    socket.once(eventName, handler);
  });
}

async function main() {
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  console.log(`\nRunning Socket.IO & Security Tests against ${baseUrl}\n`);

  const originalAlertCreate = Alert.create.bind(Alert);
  const originalAlertFind = Alert.find.bind(Alert);
  const originalWorkflowFind = Workflow.find.bind(Workflow);

  const createdAlerts = [];
  Alert.create = async (doc) => {
    const created = {
      _id: new mongoose.Types.ObjectId().toString(),
      ...doc,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    createdAlerts.push(created);
    return created;
  };

  let clientA = null;
  let clientB = null;

  try {
    // 1. Socket connection without a token is rejected
    await runTest("1. Socket connection without a token is rejected", async () => {
      const err = await expectRejection(baseUrl, {});
      assert.match(err.message, /token/i);
    });

    // 2. Socket connection with an invalid token is rejected
    await runTest("2. Socket connection with an invalid token is rejected", async () => {
      const err = await expectRejection(baseUrl, { token: "invalid.jwt.token" });
      assert.match(err.message, /invalid/i);
    });

    await runTest("2b. Socket connection with token missing userId is rejected", async () => {
      const err = await expectRejection(baseUrl, { token: missingUserIdToken });
      assert.match(err.message, /invalid/i);
    });

    // 3. Socket connection with an expired token is rejected
    await runTest("3. Socket connection with an expired token is rejected", async () => {
      const err = await expectRejection(baseUrl, { token: expiredToken });
      assert.match(err.message, /expired/i);
    });

    // 4. Socket connection with a valid token succeeds
    await runTest("4. Socket connection with a valid token succeeds (User A & User B)", async () => {
      clientA = await connectSocket(baseUrl, { token: tokenUserA });
      clientB = await connectSocket(baseUrl, { token: tokenUserB });
      assert.ok(clientA.connected, "Client A should be connected");
      assert.ok(clientB.connected, "Client B should be connected");
    });

    // 5. Authenticated User A joins only User A's room
    await runTest("5. Authenticated User A joins only User A's room", async () => {
      const serverSocketA = io.sockets.sockets.get(clientA.id);
      assert.ok(serverSocketA, "Server socket A must exist");
      assert.equal(serverSocketA.user.userId, USER_A_ID);
      assert.ok(serverSocketA.rooms.has(`user:${USER_A_ID}`), "Socket A must be in user:A room");
      assert.ok(!serverSocketA.rooms.has(`user:${USER_B_ID}`), "Socket A must NOT be in user:B room");
      assert.deepEqual(Array.from(serverSocketA.rooms).sort(), [clientA.id, `user:${USER_A_ID}`].sort());
    });

    // 6. Authenticated User B joins only User B's room (and cannot join User A's room via client events)
    await runTest("6. Authenticated User B joins only User B's room and cannot join A's room via client events", async () => {
      clientB.emit("join", `user:${USER_A_ID}`);
      clientB.emit("joinRoom", `user:${USER_A_ID}`);
      await new Promise((r) => setTimeout(r, 150));

      const serverSocketB = io.sockets.sockets.get(clientB.id);
      assert.ok(serverSocketB, "Server socket B must exist");
      assert.equal(serverSocketB.user.userId, USER_B_ID);
      assert.ok(serverSocketB.rooms.has(`user:${USER_B_ID}`), "Socket B must be in user:B room");
      assert.ok(!serverSocketB.rooms.has(`user:${USER_A_ID}`), "Socket B must NOT be in user:A room");
      assert.deepEqual(Array.from(serverSocketB.rooms).sort(), [clientB.id, `user:${USER_B_ID}`].sort());
    });

    // 7 & 8. User A receives their own newAlert event; User B does NOT receive User A's alert
    await runTest("7 & 8. User A receives own newAlert and User B does not receive User A's alert", async () => {
      const workflowA = {
        _id: new mongoose.Types.ObjectId().toString(),
        userId: USER_A_ID,
        name: "High Temp User A",
        action: "alert",
        condition: { parameter: "temperature", operator: "greater_than", value: 80 },
      };
      const readingA = { deviceId: "DEV-A-01", temperature: 92, userId: USER_A_ID };

      const waitA = waitForEvent(clientA, "newAlert");
      const guardB = expectNoEvent(clientB, "newAlert");

      const execResult = await executeAction(workflowA, readingA, io);
      assert.equal(execResult.success, true);

      const [receivedA] = await Promise.all([waitA, guardB]);
      assert.equal(String(receivedA.userId), USER_A_ID);
      assert.equal(receivedA.deviceId, "DEV-A-01");
      assert.equal(receivedA.message, "temperature is 92. Condition: temperature greater_than 80.");
    });

    // 9. User B receives their own alert and User A does not receive User B's alert
    await runTest("9. User B receives own newAlert and User A does not receive User B's alert", async () => {
      const workflowB = {
        _id: new mongoose.Types.ObjectId().toString(),
        userId: USER_B_ID,
        name: "Low Humidity User B",
        action: "alert",
        condition: { parameter: "humidity", operator: "less_than", value: 30 },
      };
      const readingB = { deviceId: "DEV-B-01", humidity: 18, userId: USER_B_ID };

      const waitB = waitForEvent(clientB, "newAlert");
      const guardA = expectNoEvent(clientA, "newAlert");

      const execResult = await executeAction(workflowB, readingB, io);
      assert.equal(execResult.success, true);

      const [receivedB] = await Promise.all([waitB, guardA]);
      assert.equal(String(receivedB.userId), USER_B_ID);
      assert.equal(receivedB.deviceId, "DEV-B-01");
      assert.equal(receivedB.message, "humidity is 18. Condition: humidity less_than 30.");
    });

    // Extra safety: missing workflow.userId never broadcasts globally
    await runTest("9b. Missing workflow.userId fails safely without global broadcast", async () => {
      const invalidWorkflow = {
        _id: new mongoose.Types.ObjectId().toString(),
        name: "Orphan Workflow",
        action: "alert",
        condition: { parameter: "temperature", operator: "greater_than", value: 50 },
      };

      const guardA = expectNoEvent(clientA, "newAlert", 300);
      const guardB = expectNoEvent(clientB, "newAlert", 300);

      const result = await executeAction(invalidWorkflow, { deviceId: "DEV-X", temperature: 99 }, io);
      assert.equal(result.success, false);
      await Promise.all([guardA, guardB]);
    });

    // 10. Existing REST APIs & workflow evaluator alert generation continue working
    await runTest("10a. Workflow evaluator triggers user-scoped alert via Socket.IO", async () => {
      const mockWorkflow = {
        _id: new mongoose.Types.ObjectId().toString(),
        userId: USER_A_ID,
        name: "Eval Temp Rule",
        deviceId: "DEV-A-02",
        action: "alert",
        isActive: true,
        isConditionActive: false,
        condition: { parameter: "temperature", operator: "greater_than", value: 70 },
        save: async () => {},
      };

      Workflow.find = async (query) => {
        assert.equal(query.userId, USER_A_ID);
        assert.equal(query.deviceId, "DEV-A-02");
        return [mockWorkflow];
      };

      const waitA = waitForEvent(clientA, "newAlert");
      const guardB = expectNoEvent(clientB, "newAlert", 300);

      const results = await evaluateWorkflows(
        { deviceId: "DEV-A-02", temperature: 85, userId: USER_A_ID },
        io
      );

      assert.equal(results.length, 1);
      assert.equal(results[0].executed, true);
      assert.equal(results[0].execution.success, true);

      const [alertA] = await Promise.all([waitA, guardB]);
      assert.equal(alertA.deviceId, "DEV-A-02");
    });

    await runTest("10b. Existing REST APIs (/api/health, /api/auth/me, /api/alerts) work with JWT auth", async () => {
      const healthRes = await axios.get(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.data.success, true);

      const unauthMe = await axios.get(`${baseUrl}/api/auth/me`, { validateStatus: () => true });
      assert.equal(unauthMe.status, 401);

      const authMe = await axios.get(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${tokenUserA}` },
      });
      assert.equal(authMe.status, 200);
      assert.equal(authMe.data.user.userId, USER_A_ID);

      Alert.find = (query) => {
        assert.equal(query.userId, USER_A_ID);
        return {
          sort: async () => createdAlerts.filter((a) => String(a.userId) === USER_A_ID),
        };
      };

      const alertsRes = await axios.get(`${baseUrl}/api/alerts`, {
        headers: { Authorization: `Bearer ${tokenUserA}` },
      });
      assert.equal(alertsRes.status, 200);
      assert.equal(alertsRes.data.success, true);
      assert.ok(alertsRes.data.count >= 2);
      assert.ok(alertsRes.data.data.every((a) => String(a.userId) === USER_A_ID));
    });

    // CORS checks
    await runTest("10c. CORS allows local dev origin and blocks untrusted or production wildcard origins", async () => {
      const allowedRes = await axios.get(`${baseUrl}/api/health`, {
        headers: { Origin: "http://localhost:5173" },
      });
      assert.equal(allowedRes.headers["access-control-allow-origin"], "http://localhost:5173");

      const blockedRes = await axios.get(`${baseUrl}/api/health`, {
        headers: { Origin: "https://evil.example.com" },
      });
      assert.equal(blockedRes.headers["access-control-allow-origin"], undefined);

      const prevEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = "production";
        const prodOrigins = getAllowedOrigins();
        assert.ok(!prodOrigins.includes("*"), "Production CORS must never use wildcard *");
        assert.ok(!prodOrigins.includes("http://localhost:5173"), "Production CORS must not include localhost dev origins by default");
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  } finally {
    Alert.create = originalAlertCreate;
    Alert.find = originalAlertFind;
    Workflow.find = originalWorkflowFind;

    if (clientA) clientA.close();
    if (clientB) clientB.close();

    await new Promise((resolve) => io.close(resolve));
    if (httpServer.listening) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Test suite crashed:", err);
  process.exit(1);
});
