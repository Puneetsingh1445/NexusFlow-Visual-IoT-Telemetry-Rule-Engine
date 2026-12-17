/**
 * testRateLimit.js — NexusFlow Rate Limiting Test Suite
 *
 * Usage (from backend/ folder):
 *   node testRateLimit.js
 *
 * Self-contained: runs against the real Express app with in-process Mongoose
 * stubs so no live MongoDB mutations are needed, and spawns isolated child
 * scenarios to test custom env thresholds for telemetryLimiter and apiLimiter.
 */

import assert from "node:assert/strict";
import http from "node:http";
import { spawnSync } from "node:child_process";
import axios from "axios";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "nexusflow-rate-limit-test-secret-key-1234";
}

const EXPECTED_429_BODY = {
  success: false,
  message: "Too many requests. Please try again later.",
};

async function runDefaultLimitsScenario() {
  const { default: app } = await import("./src/app.js");
  const { default: User } = await import("./src/models/User.js");
  const { default: Alert } = await import("./src/models/Alert.js");
  const { default: Device } = await import("./src/models/Device.js");
  const { default: TelemetryQuota } = await import("./src/models/TelemetryQuota.js");
  const { generateDeviceApiKeyPair } = await import("./src/utils/deviceApiKey.js");

  const originalUserFindOne = User.findOne.bind(User);
  const originalAlertFind = Alert.find.bind(Alert);
  const originalDeviceFindOne = Device.findOne.bind(Device);
  const originalQuotaFindOneAndUpdate = TelemetryQuota.findOneAndUpdate.bind(TelemetryQuota);
  const quotaStore = new Map();

  const validUserId = new mongoose.Types.ObjectId().toString();
  const { rawKey: deviceApiKey, keyHash: deviceKeyHash } = generateDeviceApiKeyPair();

  User.findOne = () => ({ select: async () => null });
  Alert.find = () => ({ sort: async () => [] });
  Device.findOne = (query) => {
    const matched =
      query?.apiKeyHash === deviceKeyHash
        ? {
            _id: new mongoose.Types.ObjectId().toString(),
            deviceId: "DEV_001",
            name: "Rate Limit Device",
            userId: validUserId,
            apiKeyHash: deviceKeyHash,
          }
        : null;
    const promise = Promise.resolve(matched);
    promise.select = async () => matched;
    return promise;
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

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const validToken = jwt.sign(
    { userId: validUserId, role: "user" },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );

  let passed = 0;
  let failed = 0;

  async function test(label, fn) {
    try {
      await fn();
      console.log(`  PASS  ${label}`);
      passed++;
    } catch (err) {
      console.error(`  FAIL  ${label}\n        -> ${err?.message || err}`);
      failed++;
    }
  }

  try {
    console.log(`\n[Scenario 1] Default Rate Limits on ${baseUrl}\n`);

    await test("1. Strict authLimiter allows 10 auth requests and returns 429 on the 11th", async () => {
      for (let i = 1; i <= 10; i++) {
        const path = i % 2 === 1 ? "/api/auth/login" : "/api/auth/register";
        const body =
          i % 2 === 1
            ? { email: `user${i}@example.com`, password: "Password1" }
            : { name: "Test", email: `user${i}@example.com`, password: "short" };

        const res = await axios.post(`${baseUrl}${path}`, body, {
          validateStatus: () => true,
        });
        assert.notEqual(res.status, 429, `Request ${i} should not be rate limited`);
      }

      const blockedLogin = await axios.post(
        `${baseUrl}/api/auth/login`,
        { email: "user11@example.com", password: "Password1" },
        { validateStatus: () => true }
      );
      assert.equal(blockedLogin.status, 429);
      assert.deepEqual(blockedLogin.data, EXPECTED_429_BODY);

      const blockedRegister = await axios.post(
        `${baseUrl}/api/auth/register`,
        { name: "Test", email: "user12@example.com", password: "Password1" },
        { validateStatus: () => true }
      );
      assert.equal(blockedRegister.status, 429);
      assert.deepEqual(blockedRegister.data, EXPECTED_429_BODY);
    });

    await test("2. Auth rate limit does not block /api/health or protected REST routes", async () => {
      const health = await axios.get(`${baseUrl}/api/health`);
      assert.equal(health.status, 200);

      const me = await axios.get(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${validToken}` },
      });
      assert.equal(me.status, 200);

      const alerts = await axios.get(`${baseUrl}/api/alerts`, {
        headers: { Authorization: `Bearer ${validToken}` },
      });
      assert.equal(alerts.status, 200);

      const telemetry = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "DEV_001", temperature: 25 },
        {
          headers: { "x-api-key": deviceApiKey },
          validateStatus: () => true,
        }
      );
      // 404 (device not found in stub) proves request reached telemetry controller, not 429
      assert.equal(telemetry.status, 404);
    });

    await test("3. Normal frontend polling/navigation burst on protected routes succeeds", async () => {
      for (let i = 0; i < 15; i++) {
        const res = await axios.get(`${baseUrl}/api/alerts`, {
          headers: { Authorization: `Bearer ${validToken}` },
        });
        assert.equal(res.status, 200);
      }
    });
  } finally {
    User.findOne = originalUserFindOne;
    Alert.find = originalAlertFind;
    Device.findOne = originalDeviceFindOne;
    TelemetryQuota.findOneAndUpdate = originalQuotaFindOneAndUpdate;
    await new Promise((resolve) => server.close(resolve));
  }

  return { passed, failed };
}

async function runCustomThresholdsScenario() {
  const { default: app } = await import("./src/app.js");
  const { default: Alert } = await import("./src/models/Alert.js");
  const { default: Device } = await import("./src/models/Device.js");
  const { default: TelemetryQuota } = await import("./src/models/TelemetryQuota.js");
  const { generateDeviceApiKeyPair } = await import("./src/utils/deviceApiKey.js");

  const originalAlertFind = Alert.find.bind(Alert);
  const originalDeviceFindOne = Device.findOne.bind(Device);
  const originalQuotaFindOneAndUpdate = TelemetryQuota.findOneAndUpdate.bind(TelemetryQuota);
  const quotaStore = new Map();
  const validUserId = new mongoose.Types.ObjectId().toString();
  const { rawKey: deviceApiKey, keyHash: deviceKeyHash } = generateDeviceApiKeyPair();

  Alert.find = () => ({ sort: async () => [] });
  Device.findOne = (query) => {
    const matched =
      query?.apiKeyHash === deviceKeyHash
        ? {
            _id: new mongoose.Types.ObjectId().toString(),
            deviceId: "DEV_IOT_1",
            name: "Rate Limit IoT Device",
            userId: validUserId,
            apiKeyHash: deviceKeyHash,
          }
        : null;
    const promise = Promise.resolve(matched);
    promise.select = async () => matched;
    return promise;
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

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const validToken = jwt.sign(
    { userId: validUserId, role: "user" },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );

  let passed = 0;
  let failed = 0;

  async function test(label, fn) {
    try {
      await fn();
      console.log(`  PASS  ${label}`);
      passed++;
    } catch (err) {
      console.error(`  FAIL  ${label}\n        -> ${err?.message || err}`);
      failed++;
    }
  }

  try {
    console.log(`\n[Scenario 2] Separate Telemetry & General API Rate Limits\n`);

    await test("4. apiLimiter blocks after RATE_LIMIT_API_MAX (2) with consistent 429 JSON", async () => {
      for (let i = 1; i <= 2; i++) {
        const res = await axios.get(`${baseUrl}/api/alerts`, {
          headers: { Authorization: `Bearer ${validToken}` },
        });
        assert.equal(res.status, 200);
      }

      const blocked = await axios.get(`${baseUrl}/api/alerts`, {
        headers: { Authorization: `Bearer ${validToken}` },
        validateStatus: () => true,
      });
      assert.equal(blocked.status, 429);
      assert.deepEqual(blocked.data, EXPECTED_429_BODY);
    });

    await test("5. POST /api/telemetry uses separate telemetryLimiter (5) and is not blocked by apiLimiter (2)", async () => {
      for (let i = 1; i <= 5; i++) {
        const res = await axios.post(
          `${baseUrl}/api/telemetry`,
          { deviceId: "DEV_IOT_1", temperature: 22.5 },
          {
            headers: { "x-api-key": deviceApiKey },
            validateStatus: () => true,
          }
        );
        assert.notEqual(res.status, 429, `Telemetry request ${i} should not be rate limited`);
      }

      const blocked = await axios.post(
        `${baseUrl}/api/telemetry`,
        { deviceId: "DEV_IOT_1", temperature: 22.5 },
        {
          headers: { "x-api-key": deviceApiKey },
          validateStatus: () => true,
        }
      );
      assert.equal(blocked.status, 429);
      assert.deepEqual(blocked.data, EXPECTED_429_BODY);
    });

    await test("6. Local development does not trust forwarded proxy headers", async () => {
      assert.equal(app.get("trust proxy"), false);
    });
  } finally {
    Alert.find = originalAlertFind;
    Device.findOne = originalDeviceFindOne;
    TelemetryQuota.findOneAndUpdate = originalQuotaFindOneAndUpdate;
    await new Promise((resolve) => server.close(resolve));
  }

  return { passed, failed };
}

async function main() {
  if (process.env.RATE_LIMIT_TEST_MODE === "custom") {
    const res = await runCustomThresholdsScenario();
    console.log(`\nScenario 2 Results: ${res.passed} passed, ${res.failed} failed\n`);
    process.exit(res.failed > 0 ? 1 : 0);
  }

  const res1 = await runDefaultLimitsScenario();

  const child = spawnSync(process.execPath, ["testRateLimit.js"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      NODE_ENV: "test",
      RATE_LIMIT_TEST_MODE: "custom",
      RATE_LIMIT_API_MAX: "2",
      RATE_LIMIT_TELEMETRY_MAX: "5",
    },
  });

  if (child.stdout) process.stdout.write(child.stdout);
  if (child.stderr) process.stderr.write(child.stderr);

  const totalFailed = res1.failed + (child.status !== 0 ? 1 : 0);
  console.log(`Scenario 1 Results: ${res1.passed} passed, ${res1.failed} failed`);
  if (totalFailed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Rate limit test suite crashed:", err);
  process.exit(1);
});
