/**
 * testTelemetryIntegration.js — Phase 3 Telemetry Integration & Security Test Suite
 *
 * Usage (from backend/ folder):
 *   node testTelemetryIntegration.js
 *
 * Self-contained: starts the real Express + Socket.IO server (`httpServer`, `io`)
 * and verifies device API key authentication on POST /api/telemetry,
 * JWT authentication on GET /api/telemetry/:deviceId, device status/lastSeen updates,
 * workflowEvaluator execution, Socket.IO newTelemetry/newAlert delivery,
 * and private-room isolation.
 */

import "dotenv/config";
import assert from "node:assert/strict";
import axios from "axios";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { io as createClient } from "socket.io-client";

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "nexusflow-telemetry-integration-test-secret-123";
}

const { app, httpServer, io } = await import("./src/server.js");
const { default: Device } = await import("./src/models/Device.js");
const { default: Telemetry } = await import("./src/models/Telemetry.js");
const { default: TelemetryQuota } = await import("./src/models/TelemetryQuota.js");
const { default: Workflow } = await import("./src/models/Workflow.js");
const { default: Alert } = await import("./src/models/Alert.js");
const { generateDeviceApiKeyPair } = await import("./src/utils/deviceApiKey.js");

let passed = 0;
let failed = 0;

async function runTest(label, fn) {
  try {
    await fn();
    console.log(`  PASS  ${label}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${label}\n        -> ${err?.message || err}`);
    failed++;
  }
}

async function main() {
  const USER_A = new mongoose.Types.ObjectId().toString();
  const USER_B = new mongoose.Types.ObjectId().toString();
  const DEVICE_MONGO_ID = new mongoose.Types.ObjectId().toString();

  const tokenA = jwt.sign({ userId: USER_A, role: "user" }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });
  const tokenB = jwt.sign({ userId: USER_B, role: "user" }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });

  const { rawKey: validDeviceKey, keyHash: validDeviceKeyHash } =
    generateDeviceApiKeyPair();

  const deviceRecord = {
    _id: DEVICE_MONGO_ID,
    userId: USER_A,
    name: "ESP32 DHT22 Sensor",
    deviceId: "esp32-dht22-001",
    deviceType: "other",
    location: "Wokwi Virtual Lab",
    status: "offline",
    lastSeen: null,
    apiKeyHash: validDeviceKeyHash,
    save: async function () {
      return this;
    },
  };

  const telemetryStore = [];
  const quotaStore = new Map();
  const alertStore = [];
  let failTelemetryInsert = false;
  const workflowRecord = {
    _id: new mongoose.Types.ObjectId().toString(),
    userId: USER_A,
    name: "High Temp ESP32",
    deviceId: "esp32-dht22-001",
    condition: { parameter: "temperature", operator: "greater_than", value: 30 },
    action: "alert",
    isActive: true,
    isConditionActive: false,
    save: async function () {
      return this;
    },
  };

  const origDeviceFindOne = Device.findOne.bind(Device);
  const origTelemetryCreate = Telemetry.create.bind(Telemetry);
  const origQuotaFindOneAndUpdate = TelemetryQuota.findOneAndUpdate.bind(TelemetryQuota);
  const origTelemetryFind = Telemetry.find.bind(Telemetry);
  const origWorkflowFind = Workflow.find.bind(Workflow);
  const origAlertCreate = Alert.create.bind(Alert);

  Device.findOne = (query) => {
    const matchByHash = query?.apiKeyHash && query.apiKeyHash === deviceRecord.apiKeyHash;
    const matchByOwner =
      query?.deviceId === deviceRecord.deviceId &&
      String(query?.userId) === String(deviceRecord.userId);
    const matched = matchByHash || matchByOwner ? deviceRecord : null;
    const promise = Promise.resolve(matched);
    promise.select = async () => matched;
    return promise;
  };

  Telemetry.create = async (doc) => {
    if (failTelemetryInsert) {
      throw new Error("Simulated telemetry persistence failure");
    }
    const created = {
      _id: new mongoose.Types.ObjectId().toString(),
      ...doc,
      timestamp: new Date(),
    };
    telemetryStore.push(created);
    return created;
  };

  TelemetryQuota.findOneAndUpdate = async (filter, update, options) => {
    let bucket = quotaStore.get(filter._id);
    if (!bucket && options.upsert) {
      bucket = { _id: filter._id, count: 0, ...update.$setOnInsert };
      quotaStore.set(filter._id, bucket);
    }
    if (!bucket) return null;
    bucket.count += update.$inc.count;
    return bucket;
  };

  Telemetry.find = (query) => ({
    sort: () => ({
      limit: async () =>
        telemetryStore
          .filter(
            (t) =>
              t.deviceId === query.deviceId &&
              String(t.userId) === String(query.userId)
          )
          .slice()
          .reverse(),
    }),
  });

  Workflow.find = async (query) => {
    if (
      query.deviceId === workflowRecord.deviceId &&
      String(query.userId) === String(workflowRecord.userId) &&
      query.isActive
    ) {
      return [workflowRecord];
    }
    return [];
  };

  Alert.create = async (doc) => {
    const alert = {
      _id: new mongoose.Types.ObjectId().toString(),
      ...doc,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    alertStore.push(alert);
    return alert;
  };

  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  let socketA = null;
  let socketB = null;

  const waitForSocketEvent = (socket, eventName, timeoutMs = 2000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(eventName, handler);
        reject(new Error(`Timed out waiting for ${eventName}`));
      }, timeoutMs);
      const handler = (payload) => {
        clearTimeout(timer);
        resolve(payload);
      };
      socket.once(eventName, handler);
    });

  const expectNoSocketEvent = (socket, eventName, durationMs = 300) =>
    new Promise((resolve, reject) => {
      const handler = () => {
        clearTimeout(timer);
        reject(new Error(`Unexpected ${eventName} event received`));
      };
      const timer = setTimeout(() => {
        socket.off(eventName, handler);
        resolve();
      }, durationMs);
      socket.once(eventName, handler);
    });

  try {
    console.log(`\nRunning Phase 3 Telemetry Integration Tests against ${baseUrl}\n`);

    await runTest("1. POST /api/telemetry rejects missing API key with 401", async () => {
      const res = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "esp32-dht22-001", temperature: 24.0, humidity: 40.0 },
        { validateStatus: () => true }
      );
      assert.equal(res.status, 401);
    });

    await runTest("2. POST /api/telemetry rejects personal user JWT (no API key) with 401", async () => {
      const res = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "esp32-dht22-001", temperature: 24.0, humidity: 40.0 },
        {
          headers: { Authorization: `Bearer ${tokenA}` },
          validateStatus: () => true,
        }
      );
      assert.equal(res.status, 401);
    });

    await runTest("3. POST /api/telemetry rejects invalid API key with 401", async () => {
      const res = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "esp32-dht22-001", temperature: 24.0, humidity: 40.0 },
        {
          headers: { "x-api-key": generateDeviceApiKeyPair().rawKey },
          validateStatus: () => true,
        }
      );
      assert.equal(res.status, 401);
    });

    await runTest("4. POST /api/telemetry rejects mismatched deviceId with 403", async () => {
      const res = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "other-device-999", temperature: 24.0, humidity: 40.0 },
        {
          headers: { "x-api-key": validDeviceKey },
          validateStatus: () => true,
        }
      );
      assert.equal(res.status, 403);
    });

    await runTest("5. POST /api/telemetry rejects userId in body and invalid sensor bounds with 422", async () => {
      const withUserId = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "esp32-dht22-001", temperature: 24.0, userId: USER_B },
        {
          headers: { "x-api-key": validDeviceKey },
          validateStatus: () => true,
        }
      );
      assert.equal(withUserId.status, 422);

      const badTemp = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "esp32-dht22-001", temperature: 250, humidity: 40.0 },
        {
          headers: { "x-api-key": validDeviceKey },
          validateStatus: () => true,
        }
      );
      assert.equal(badTemp.status, 422);

      const badHumidity = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "esp32-dht22-001", temperature: 24.0, humidity: 120 },
        {
          headers: { "x-api-key": validDeviceKey },
          validateStatus: () => true,
        }
      );
      assert.equal(badHumidity.status, 422);
    });

    await runTest("6. Valid device API key saves telemetry, updates status/lastSeen, evaluates workflow, and emits Socket.IO alert", async () => {
      socketA = createClient(baseUrl, {
        auth: { token: tokenA },
        reconnection: false,
        timeout: 3000,
      });

      await new Promise((resolve, reject) => {
        socketA.on("connect", resolve);
        socketA.on("connect_error", reject);
      });
      socketB = createClient(baseUrl, {
        auth: { token: tokenB },
        reconnection: false,
        timeout: 3000,
      });
      await new Promise((resolve, reject) => {
        socketB.on("connect", resolve);
        socketB.on("connect_error", reject);
      });

      // Normal reading (24°C) — saves telemetry, marks device online, does not trigger (>30)
      const telemetryA = waitForSocketEvent(socketA, "newTelemetry");
      const noTelemetryB = expectNoSocketEvent(socketB, "newTelemetry");
      const normalRes = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "esp32-dht22-001", temperature: 24.0, humidity: 40.0, pressure: 1013.25 },
        { headers: { "x-api-key": validDeviceKey } }
      );
      assert.equal(normalRes.status, 201);
      assert.deepEqual(Object.keys(normalRes.data).sort(), ["data", "message", "success"]);
      assert.equal(normalRes.data.success, true);
      assert.equal(normalRes.data.message, "Telemetry received successfully");
      assert.deepEqual(Object.keys(normalRes.data.data).sort(), ["_id", "deviceId", "timestamp"]);
      assert.ok(normalRes.data.data._id);
      assert.equal(normalRes.data.data.deviceId, "esp32-dht22-001");
      assert.ok(normalRes.data.data.timestamp);
      assert.equal(JSON.stringify(normalRes.data).includes(USER_A), false);
      assert.equal(JSON.stringify(normalRes.data).includes("workflow"), false);
      assert.equal(JSON.stringify(normalRes.data).includes("alert"), false);
      assert.equal(telemetryStore.length, 1);
      assert.equal(String(telemetryStore[0].userId), USER_A);
      assert.equal(deviceRecord.status, "online");
      assert.ok(deviceRecord.lastSeen instanceof Date);
      const receivedTelemetry = await telemetryA;
      await noTelemetryB;
      assert.deepEqual(Object.keys(receivedTelemetry).sort(), [
        "deviceId", "humidity", "pressure", "temperature", "timestamp",
      ]);
      assert.equal(receivedTelemetry.deviceId, "esp32-dht22-001");
      assert.equal(receivedTelemetry.temperature, 24.0);
      assert.equal(receivedTelemetry.humidity, 40.0);
      assert.equal(receivedTelemetry.pressure, 1013.25);
      assert.equal(typeof receivedTelemetry.timestamp, "string");

      // High temp reading (35°C) — triggers workflow alert over Socket.IO
      const alertPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Timed out waiting for newAlert")), 2000);
        socketA.once("newAlert", (alert) => {
          clearTimeout(timer);
          resolve(alert);
        });
      });
      const noAlertB = expectNoSocketEvent(socketB, "newAlert");

      const highRes = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "esp32-dht22-001", temperature: 35.0, humidity: 45.0 },
        { headers: { "x-api-key": validDeviceKey } }
      );
      assert.equal(highRes.status, 201);
      assert.deepEqual(Object.keys(highRes.data).sort(), ["data", "message", "success"]);
      assert.deepEqual(Object.keys(highRes.data.data).sort(), ["_id", "deviceId", "timestamp"]);
      assert.equal(workflowRecord.isConditionActive, true);
      assert.equal(alertStore.length, 1);
      assert.equal(alertStore[0].workflowName, "High Temp ESP32");

      const receivedAlert = await alertPromise;
      await noAlertB;
      assert.equal(receivedAlert.deviceId, "esp32-dht22-001");
      assert.equal(String(receivedAlert.userId), USER_A);
    });

    await runTest("6b. Telemetry persistence failure emits no newTelemetry event", async () => {
      failTelemetryInsert = true;
      const noTelemetryA = expectNoSocketEvent(socketA, "newTelemetry");
      const noTelemetryB = expectNoSocketEvent(socketB, "newTelemetry");
      try {
        const res = await axios.post(
          `${baseUrl}/api/telemetry`,
          { deviceId: "esp32-dht22-001", temperature: 26.0, humidity: 42.0 },
          {
            headers: { "x-api-key": validDeviceKey },
            validateStatus: () => true,
          }
        );
        assert.equal(res.status, 500);
        assert.equal(res.data.message, "An unexpected server error occurred. Please try again later.");
      } finally {
        failTelemetryInsert = false;
      }
      await Promise.all([noTelemetryA, noTelemetryB]);
    });

    await runTest("6c. Telemetry ingestion remains successful when Socket.IO is unavailable", async () => {
      app.set("io", null);
      try {
        const res = await axios.post(
          `${baseUrl}/api/telemetry`,
          { deviceId: "esp32-dht22-001", temperature: 27.0, humidity: 43.0 },
          { headers: { "x-api-key": validDeviceKey } }
        );
        assert.equal(res.status, 201);
        assert.equal(res.data.message, "Telemetry received successfully");
      } finally {
        app.set("io", io);
      }
    });

    await runTest("7. GET /api/telemetry/:deviceId enforces JWT auth (rejects API key / unauthenticated) and returns user-scoped data", async () => {
      const noJwt = await axios.get(`${baseUrl}/api/telemetry/esp32-dht22-001`, {
        headers: { "x-api-key": validDeviceKey },
        validateStatus: () => true,
      });
      assert.equal(noJwt.status, 401);

      const ownerGet = await axios.get(`${baseUrl}/api/telemetry/esp32-dht22-001`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(ownerGet.status, 200);
      assert.equal(ownerGet.data.count, 3);

      const otherUserGet = await axios.get(`${baseUrl}/api/telemetry/esp32-dht22-001`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(otherUserGet.status, 200);
      assert.equal(otherUserGet.data.count, 0);
    });
  } finally {
    Device.findOne = origDeviceFindOne;
    Telemetry.create = origTelemetryCreate;
    TelemetryQuota.findOneAndUpdate = origQuotaFindOneAndUpdate;
    Telemetry.find = origTelemetryFind;
    Workflow.find = origWorkflowFind;
    Alert.create = origAlertCreate;

    if (socketA) socketA.close();
    if (socketB) socketB.close();
    await new Promise((resolve) => io.close(resolve));
    if (httpServer.listening) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Telemetry integration test runner crashed:", err);
  process.exit(1);
});
