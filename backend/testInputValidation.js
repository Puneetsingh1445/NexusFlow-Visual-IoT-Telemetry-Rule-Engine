/**
 * testInputValidation.js — NexusFlow Input Validation Security Test Suite
 *
 * Usage (from backend/ folder):
 *   node testInputValidation.js
 *
 * Self-contained: exercises Zod schemas directly and runs HTTP tests against
 * the real Express app with in-process Mongoose stubs.
 */

import assert from "node:assert/strict";
import http from "node:http";
import axios from "axios";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "nexusflow-validation-test-secret-key-1234";
}
process.env.WEBHOOK_ALLOWED_HOSTS = "hooks.example.com";
process.env.RATE_LIMIT_AUTH_MAX = "100";

const { default: app } = await import("./src/app.js");
const { default: Device } = await import("./src/models/Device.js");
const { default: Telemetry } = await import("./src/models/Telemetry.js");
const { default: TelemetryQuota } = await import("./src/models/TelemetryQuota.js");
const { default: Workflow } = await import("./src/models/Workflow.js");
const { default: Alert } = await import("./src/models/Alert.js");
const { default: User } = await import("./src/models/User.js");

const { createTelemetrySchema } = await import(
  "./src/validators/telemetry.validators.js"
);
const { generateDeviceApiKeyPair } = await import("./src/utils/deviceApiKey.js");
const {
  createWorkflowSchema,
  updateWorkflowSchema,
} = await import("./src/validators/workflow.validators.js");
const {
  createDeviceSchema,
  updateDeviceSchema,
} = await import("./src/validators/device.validators.js");
const {
  registerSchema,
  loginSchema,
} = await import("./src/validators/auth.validators.js");
const { updateWorkflow } = await import(
  "./src/controllers/workflowController.js"
);
const { updateDevice } = await import(
  "./src/controllers/deviceController.js"
);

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
  const tokenA = jwt.sign({ userId: USER_A, role: "user" }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });
  const tokenB = jwt.sign({ userId: USER_B, role: "user" }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });

  // Save originals to restore cleanly
  const origUserFindOne = User.findOne.bind(User);
  const origUserCreate = User.create.bind(User);
  const origDeviceFindOne = Device.findOne.bind(Device);
  const origDeviceFindOneAndUpdate = Device.findOneAndUpdate.bind(Device);
  const origTelemetryCreate = Telemetry.create.bind(Telemetry);
  const origQuotaFindOneAndUpdate = TelemetryQuota.findOneAndUpdate.bind(TelemetryQuota);
  const origWorkflowFind = Workflow.find.bind(Workflow);
  const origWorkflowFindOne = Workflow.findOne.bind(Workflow);
  const origWorkflowCreate = Workflow.create.bind(Workflow);
  const origWorkflowFindOneAndUpdate = Workflow.findOneAndUpdate.bind(Workflow);
  const origAlertFind = Alert.find.bind(Alert);

  const ownedWorkflowId = new mongoose.Types.ObjectId().toString();
  const ownedDeviceMongoId = new mongoose.Types.ObjectId().toString();

  let capturedWorkflowUpdateArgs = null;
  let capturedDeviceUpdateArgs = null;

  const { rawKey: deviceApiKeyA, keyHash: deviceKeyHashA } = generateDeviceApiKeyPair();
  const quotaStore = new Map();

  User.findOne = async () => null;
  Device.findOne = (query) => {
    const isAuthLookup = query.apiKeyHash === deviceKeyHashA;
    const isOwnerLookup = query.userId === USER_A && query.deviceId === "DEV_A_01";
    const matchedDevice =
      isAuthLookup || isOwnerLookup
        ? {
            _id: ownedDeviceMongoId,
            deviceId: "DEV_A_01",
            name: "Sensor A",
            userId: USER_A,
            apiKeyHash: deviceKeyHashA,
            status: "offline",
            lastSeen: null,
            save: async function () {
              return this;
            },
          }
        : null;

    const promise = Promise.resolve(matchedDevice);
    promise.select = async () => matchedDevice;
    return promise;
  };
  Device.findOneAndUpdate = async (filter, update, options) => {
    capturedDeviceUpdateArgs = { filter, update, options };
    if (filter._id === ownedDeviceMongoId && filter.userId === USER_A) {
      return {
        _id: ownedDeviceMongoId,
        userId: USER_A,
        deviceId: "DEV_A_01",
        name: update.$set?.name || "Sensor A",
        deviceType: update.$set?.deviceType || "temperature",
      };
    }
    return null;
  };
  Telemetry.create = async (doc) => ({
    _id: new mongoose.Types.ObjectId().toString(),
    ...doc,
    timestamp: new Date(),
  });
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
  Workflow.find = async () => [];
  Workflow.findOne = async ({ _id, userId }) => {
    if (_id === ownedWorkflowId && userId === USER_A) {
      return {
        _id: ownedWorkflowId,
        userId: USER_A,
        deviceId: "DEV_A_01",
        action: "webhook",
        webhookUrl: "https://hooks.example.com/hook",
      };
    }
    return null;
  };
  Workflow.create = async (doc) => ({
    _id: ownedWorkflowId,
    ...doc,
  });
  Workflow.findOneAndUpdate = async (filter, update, options) => {
    capturedWorkflowUpdateArgs = { filter, update, options };
    if (filter._id === ownedWorkflowId && filter.userId === USER_A) {
      return {
        _id: ownedWorkflowId,
        userId: USER_A,
        deviceId: "DEV_A_01",
        name: update.$set?.name || "Rule A",
        action: update.$set?.action || "alert",
        webhookUrl: update.$set?.webhookUrl ?? null,
        isActive: update.$set?.isActive ?? true,
      };
    }
    return null;
  };
  Alert.find = () => ({ sort: async () => [] });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const request = (method, path, data, headers = {}) =>
    axios({
      method,
      url: `${baseUrl}${path}`,
      data,
      headers,
      validateStatus: () => true,
    });

  console.log(`\nRunning Input Validation Security Tests against ${baseUrl}\n`);

  try {
    await runTest("0. Password validation enforces bcrypt's 72 UTF-8 byte limit", async () => {
      const exactAsciiPassword = `${"A".repeat(71)}1`;
      const exactUnicodePassword = `${"é".repeat(35)}A1`;
      const longAsciiPassword = `${"A".repeat(72)}1`;
      const longUnicodePassword = `${"é".repeat(36)}A1`;

      assert.equal(Buffer.byteLength(exactAsciiPassword, "utf8"), 72);
      assert.equal(Buffer.byteLength(exactUnicodePassword, "utf8"), 72);
      assert.equal(registerSchema.safeParse({
        name: "Boundary Test",
        email: "boundary@example.com",
        password: exactAsciiPassword,
      }).success, true);
      assert.equal(registerSchema.safeParse({
        name: "Boundary Test",
        email: "boundary@example.com",
        password: exactUnicodePassword,
      }).success, true);
      assert.equal(loginSchema.safeParse({ email: "boundary@example.com", password: exactAsciiPassword }).success, true);
      assert.equal(loginSchema.safeParse({ email: "boundary@example.com", password: exactUnicodePassword }).success, true);

      for (const password of [longAsciiPassword, longUnicodePassword]) {
        assert.ok(Buffer.byteLength(password, "utf8") > 72);
        assert.equal(registerSchema.safeParse({
          name: "Boundary Test",
          email: "boundary@example.com",
          password,
        }).success, false);
        assert.equal(loginSchema.safeParse({ email: "boundary@example.com", password }).success, false);
      }

      const rejectedRegistration = await request("POST", "/api/auth/register", {
        name: "Boundary Test",
        email: "over-limit@example.com",
        password: longAsciiPassword,
      });
      assert.equal(rejectedRegistration.status, 422);
      assert.equal(JSON.stringify(rejectedRegistration.data).includes(longAsciiPassword), false);

      const validExistingPassword = "ExistingPass9";
      const existingPasswordHash = await bcrypt.hash(validExistingPassword, 12);
      const existingUser = {
        _id: new mongoose.Types.ObjectId(),
        name: "Existing User",
        email: "existing@example.com",
        role: "user",
        password: existingPasswordHash,
      };
      User.findOne = () => ({ select: async () => existingUser });
      try {
        const compatibleLogin = await request("POST", "/api/auth/login", {
          email: existingUser.email,
          password: validExistingPassword,
        });
        assert.equal(compatibleLogin.status, 200);
        assert.equal(compatibleLogin.data.success, true);
      } finally {
        User.findOne = async () => null;
      }
    });

    await runTest("0b. Registration hides duplicate email and never returns a login token", async () => {
      const originalCreate = User.create;
      const newEmail = "neutral-new@example.com";
      const duplicateEmail = "neutral-existing@example.com";
      User.create = async (doc) => ({ _id: new mongoose.Types.ObjectId(), ...doc });
      const first = await request("POST", "/api/auth/register", {
        name: "Neutral Test", email: newEmail, password: "SafePass123",
      });

      User.create = async () => {
        const duplicate = new Error("duplicate key");
        duplicate.code = 11000;
        duplicate.keyPattern = { email: 1 };
        duplicate.keyValue = { email: duplicateEmail };
        throw duplicate;
      };
      const duplicate = await request("POST", "/api/auth/register", {
        name: "Neutral Test", email: duplicateEmail, password: "SafePass123",
      });
      User.create = originalCreate;

      assert.equal(first.status, 200);
      assert.equal(duplicate.status, first.status);
      assert.deepEqual(duplicate.data, first.data);
      assert.equal("token" in first.data, false);
      assert.equal("data" in first.data, false);
    });

    await runTest("0c. Unknown and incorrect login credentials receive the same generic response", async () => {
      const originalFindOne = User.findOne;
      const originalCompare = bcrypt.compare;
      let unknownAccountCompared = false;
      const validHash = await bcrypt.hash("SafePass123", 12);
      User.findOne = () => ({ select: async () => ({
        _id: new mongoose.Types.ObjectId(), name: "Test User", email: "known@example.com",
        role: "user", password: validHash,
      }) });
      const wrongPassword = await request("POST", "/api/auth/login", {
        email: "known@example.com", password: "WrongPass123",
      });
      User.findOne = () => ({ select: async () => null });
      bcrypt.compare = async (...args) => {
        unknownAccountCompared = true;
        return originalCompare(...args);
      };
      const unknownEmail = await request("POST", "/api/auth/login", {
        email: "unknown@example.com", password: "WrongPass123",
      });
      User.findOne = originalFindOne;
      bcrypt.compare = originalCompare;

      assert.equal(unknownEmail.status, wrongPassword.status);
      assert.deepEqual(unknownEmail.data, wrongPassword.data);
      assert.equal(unknownEmail.data.message, "Invalid email or password");
      assert.equal(unknownAccountCompared, true);
    });

    // ── 1. Non-finite & coerced numeric values ────────────────────────────────
    await runTest("1a. Zod rejects literal NaN, Infinity, -Infinity across all numeric fields", async () => {
      for (const bad of [NaN, Infinity, -Infinity, "NaN", "Infinity", "-Infinity", "", null, true, false]) {
        assert.equal(
          createTelemetrySchema.safeParse({ deviceId: "DEV_A_01", temperature: bad }).success,
          false,
          `temperature=${String(bad)} must fail`
        );
        assert.equal(
          createTelemetrySchema.safeParse({ deviceId: "DEV_A_01", humidity: bad }).success,
          false,
          `humidity=${String(bad)} must fail`
        );
        assert.equal(
          createTelemetrySchema.safeParse({ deviceId: "DEV_A_01", pressure: bad }).success,
          false,
          `pressure=${String(bad)} must fail`
        );
        assert.equal(
          createWorkflowSchema.safeParse({
            name: "WF",
            deviceId: "DEV_A_01",
            condition: { parameter: "temperature", operator: "greater_than", value: bad },
            action: "alert",
          }).success,
          false,
          `condition.value=${String(bad)} must fail`
        );
      }
    });

    await runTest("1b. POST /api/telemetry rejects non-finite/coerced values and out-of-bounds readings", async () => {
      const invalidPayloads = [
        { deviceId: "DEV_A_01", temperature: "NaN" },
        { deviceId: "DEV_A_01", temperature: "Infinity" },
        { deviceId: "DEV_A_01", temperature: "-Infinity" },
        { deviceId: "DEV_A_01", temperature: "" },
        { deviceId: "DEV_A_01", humidity: null },
        { deviceId: "DEV_A_01", pressure: false },
        { deviceId: "DEV_A_01", temperature: -100.1 },
        { deviceId: "DEV_A_01", temperature: 200.1 },
        { deviceId: "DEV_A_01", humidity: -0.1 },
        { deviceId: "DEV_A_01", humidity: 100.1 },
        { deviceId: "DEV_A_01", pressure: -0.01 },
        { deviceId: "DEV_A_01", temperature: 25, timestamp: null },
        { deviceId: "DEV_A_01", temperature: 25, timestamp: true },
      ];

      for (const payload of invalidPayloads) {
        const res = await request("POST", "/api/telemetry", payload, {
          "x-api-key": deviceApiKeyA,
        });
        assert.equal(res.status, 422, `Expected 422 for ${JSON.stringify(payload)}, got ${res.status}`);
        assert.equal(res.data.success, false);
        assert.equal(res.data.message, "Validation failed");
      }

      // Valid boundaries including numeric string & large finite pressure (>= 0, no arbitrary cap)
      const validRes = await request(
        "POST",
        "/api/telemetry",
        { deviceId: "DEV_A_01", temperature: "-100", humidity: 100, pressure: 25000 },
        { "x-api-key": deviceApiKeyA }
      );
      assert.equal(validRes.status, 201);
      assert.equal(validRes.data.success, true);
    });

    await runTest("1c. Workflow condition.value enforces parameter-specific bounds", async () => {
      const badWorkflowConditions = [
        { parameter: "temperature", operator: "greater_than", value: -101 },
        { parameter: "temperature", operator: "greater_than", value: 201 },
        { parameter: "humidity", operator: "less_than", value: -1 },
        { parameter: "humidity", operator: "less_than", value: 101 },
        { parameter: "pressure", operator: "greater_than", value: -1 },
        { parameter: "pressure", operator: "greater_than", value: "Infinity" },
      ];

      for (const condition of badWorkflowConditions) {
        const res = await request(
          "POST",
          "/api/workflows",
          {
            name: "Bound Check",
            deviceId: "DEV_A_01",
            condition,
            action: "alert",
          },
          { Authorization: `Bearer ${tokenA}` }
        );
        assert.equal(res.status, 422, `Expected 422 for condition ${JSON.stringify(condition)}`);
      }

      // Valid pressure threshold with no arbitrary upper limit
      const validRes = await request(
        "POST",
        "/api/workflows",
        {
          name: "High Pressure",
          deviceId: "DEV_A_01",
          condition: { parameter: "pressure", operator: "greater_than", value: 15000 },
          action: "alert",
        },
        { Authorization: `Bearer ${tokenA}` }
      );
      assert.equal(validRes.status, 201);
    });

    // ── 2. Empty update requests ──────────────────────────────────────────────
    await runTest("2a. Empty workflow and device update requests return HTTP 422", async () => {
      const wfRes = await request("PUT", `/api/workflows/${ownedWorkflowId}`, {}, {
        Authorization: `Bearer ${tokenA}`,
      });
      assert.equal(wfRes.status, 422);
      assert.equal(wfRes.data.success, false);

      const devRes = await request("PUT", `/api/devices/${ownedDeviceMongoId}`, {}, {
        Authorization: `Bearer ${tokenA}`,
      });
      assert.equal(devRes.status, 422);
      assert.equal(devRes.data.success, false);
    });

    await runTest("2b. Controllers reject empty updates directly (defense-in-depth)", async () => {
      let capturedErr = null;
      await updateWorkflow(
        { user: { userId: USER_A }, params: { id: ownedWorkflowId }, body: { userId: USER_B } },
        {},
        (err) => {
          capturedErr = err;
        }
      );
      assert.equal(capturedErr?.statusCode, 422);

      capturedErr = null;
      await updateDevice(
        { user: { userId: USER_A }, params: { id: ownedDeviceMongoId }, body: {} },
        {},
        (err) => {
          capturedErr = err;
        }
      );
      assert.equal(capturedErr?.statusCode, 422);
    });

    // ── 3. Invalid IDs (ObjectIds and deviceIds) ──────────────────────────────
    await runTest("3a. Invalid MongoDB ObjectIds return HTTP 422 across all :id routes", async () => {
      const badIds = ["abc", "12345678901234567890123", "zzzzzzzzzzzzzzzzzzzzzzzz"];
      for (const badId of badIds) {
        for (const [method, path, body] of [
          ["GET", `/api/devices/${badId}`, undefined],
          ["PUT", `/api/devices/${badId}`, { name: "X" }],
          ["DELETE", `/api/devices/${badId}`, undefined],
          ["PUT", `/api/workflows/${badId}`, { name: "X" }],
          ["DELETE", `/api/workflows/${badId}`, undefined],
          ["PATCH", `/api/alerts/${badId}/read`, undefined],
          ["DELETE", `/api/alerts/${badId}`, undefined],
        ]) {
          const res = await request(method, path, body, {
            Authorization: `Bearer ${tokenA}`,
          });
          assert.equal(res.status, 422, `${method} ${path} should return 422, got ${res.status}`);
        }
      }
    });

    await runTest("3b. Invalid deviceIds are rejected consistently in params and bodies", async () => {
      const badDeviceIds = ["dev space", "dev$inject", "a".repeat(65)];
      for (const badDevId of badDeviceIds) {
        const enc = encodeURIComponent(badDevId);
        const r1 = await request("GET", `/api/telemetry/${enc}`, undefined, {
          Authorization: `Bearer ${tokenA}`,
        });
        assert.equal(r1.status, 422, `GET /api/telemetry/${badDevId}`);

        const r2 = await request("GET", `/api/alerts/device/${enc}`, undefined, {
          Authorization: `Bearer ${tokenA}`,
        });
        assert.equal(r2.status, 422, `GET /api/alerts/device/${badDevId}`);

        assert.equal(
          createTelemetrySchema.safeParse({ deviceId: badDevId, temperature: 25 }).success,
          false,
          `createTelemetrySchema deviceId=${badDevId}`
        );

        const r3 = await request(
          "POST",
          "/api/telemetry",
          { deviceId: badDevId, temperature: 25 },
          { "x-api-key": deviceApiKeyA }
        );
        assert.equal(r3.status, 403, `POST /api/telemetry mismatched deviceId=${badDevId}`);

        const r4 = await request(
          "POST",
          "/api/workflows",
          {
            name: "WF",
            deviceId: badDevId,
            condition: { parameter: "temperature", operator: "greater_than", value: 25 },
            action: "alert",
          },
          { Authorization: `Bearer ${tokenA}` }
        );
        assert.equal(r4.status, 422, `POST /api/workflows deviceId=${badDevId}`);

        const r5 = await request(
          "POST",
          "/api/devices",
          { name: "Sensor", deviceId: badDevId, deviceType: "temperature" },
          { Authorization: `Bearer ${tokenA}` }
        );
        assert.equal(r5.status, 422, `POST /api/devices deviceId=${badDevId}`);
      }
    });

    // ── 4. Oversized strings and payloads ─────────────────────────────────────
    await runTest("4a. Oversized string fields return HTTP 422", async () => {
      const regEmail = await request("POST", "/api/auth/register", {
        name: "User",
        email: `${"a".repeat(250)}@example.com`,
        password: "Password1",
      });
      assert.equal(regEmail.status, 422);

      const loginPw = await request("POST", "/api/auth/login", {
        email: "user@example.com",
        password: "A".repeat(129),
      });
      assert.equal(loginPw.status, 422);

      const wfLongUrl = await request(
        "POST",
        "/api/workflows",
        {
          name: "WF",
          deviceId: "DEV_A_01",
          condition: { parameter: "temperature", operator: "greater_than", value: 30 },
          action: "webhook",
          webhookUrl: `https://hooks.example.com/${"a".repeat(2050)}`,
        },
        { Authorization: `Bearer ${tokenA}` }
      );
      assert.equal(wfLongUrl.status, 422);

      const wfLongDesc = await request(
        "PUT",
        `/api/workflows/${ownedWorkflowId}`,
        { description: "x".repeat(501) },
        { Authorization: `Bearer ${tokenA}` }
      );
      assert.equal(wfLongDesc.status, 422);
    });

    await runTest("4b. Oversized JSON payload (>16kb) returns HTTP 413 and malformed JSON returns 400", async () => {
      const bigBody = JSON.stringify({
        deviceId: "DEV_A_01",
        temperature: 25,
        padding: "x".repeat(20 * 1024),
      });
      const bigRes = await axios.post(`${baseUrl}/api/telemetry`, bigBody, {
        headers: {
          "x-api-key": deviceApiKeyA,
          "Content-Type": "application/json",
        },
        validateStatus: () => true,
      });
      assert.equal(bigRes.status, 413);
      assert.equal(bigRes.data.success, false);

      const badJsonRes = await axios.post(`${baseUrl}/api/telemetry`, '{"bad":', {
        headers: {
          "x-api-key": deviceApiKeyA,
          "Content-Type": "application/json",
        },
        validateStatus: () => true,
      });
      assert.equal(badJsonRes.status, 400);
      assert.equal(badJsonRes.data.success, false);
    });

    // ── 5. Unknown fields rejected consistently ───────────────────────────────
    await runTest("5. Unknown fields are rejected consistently across schemas", async () => {
      assert.equal(
        registerSchema.safeParse({
          name: "A",
          email: "a@example.com",
          password: "Password1",
          role: "admin",
        }).success,
        false
      );
      assert.equal(
        loginSchema.safeParse({
          email: "a@example.com",
          password: "Password1",
          extra: 1,
        }).success,
        false
      );
      assert.equal(
        createDeviceSchema.safeParse({
          name: "Dev",
          deviceId: "DEV_1",
          deviceType: "temperature",
          userId: USER_B,
        }).success,
        false
      );
      assert.equal(
        updateDeviceSchema.safeParse({ name: "New", unknownField: 1 }).success,
        false
      );
      assert.equal(
        updateWorkflowSchema.safeParse({ name: "New", unknownField: 1 }).success,
        false
      );

      const unknownTelemetry = await request(
        "POST",
        "/api/telemetry",
        { deviceId: "DEV_A_01", temperature: 25, userId: USER_B },
        { "x-api-key": deviceApiKeyA }
      );
      assert.equal(unknownTelemetry.status, 422);

      const unknownCondition = await request(
        "POST",
        "/api/workflows",
        {
          name: "WF",
          deviceId: "DEV_A_01",
          condition: {
            parameter: "temperature",
            operator: "greater_than",
            value: 30,
            $where: "1==1",
          },
          action: "alert",
        },
        { Authorization: `Bearer ${tokenA}` }
      );
      assert.equal(unknownCondition.status, 422);
    });

    // ── 6. Unauthorized updates & validation/ownership bypasses ───────────────
    await runTest("6a. Protected/immutable fields cannot be modified on workflow or device updates", async () => {
      for (const body of [
        { userId: USER_B },
        { deviceId: "DEV_B_01" },
        { isConditionActive: true },
        { name: "Valid", isConditionActive: false },
        { name: "Valid", userId: USER_B },
      ]) {
        const res = await request("PUT", `/api/workflows/${ownedWorkflowId}`, body, {
          Authorization: `Bearer ${tokenA}`,
        });
        assert.equal(res.status, 422, `Workflow update should reject ${JSON.stringify(body)}`);
      }

      for (const body of [
        { userId: USER_B },
        { deviceId: "DEV_B_01" },
        { name: "Valid", userId: USER_B },
      ]) {
        const res = await request("PUT", `/api/devices/${ownedDeviceMongoId}`, body, {
          Authorization: `Bearer ${tokenA}`,
        });
        assert.equal(res.status, 422, `Device update should reject ${JSON.stringify(body)}`);
      }
    });

    await runTest("6b. Unauthorized cross-user workflow & device updates return 404 and scope by userId", async () => {
      const crossWf = await request(
        "PUT",
        `/api/workflows/${ownedWorkflowId}`,
        { name: "Hijacked" },
        { Authorization: `Bearer ${tokenB}` }
      );
      assert.equal(crossWf.status, 404);
      assert.equal(capturedWorkflowUpdateArgs.filter.userId, USER_B);

      const crossDev = await request(
        "PUT",
        `/api/devices/${ownedDeviceMongoId}`,
        { name: "Hijacked" },
        { Authorization: `Bearer ${tokenB}` }
      );
      assert.equal(crossDev.status, 404);
      assert.equal(capturedDeviceUpdateArgs.filter.userId, USER_B);
    });

    await runTest("6c. Valid updates use $set allowlist and preserve response formats", async () => {
      const wfRes = await request(
        "PUT",
        `/api/workflows/${ownedWorkflowId}`,
        {
          name: "Updated Rule",
          condition: { parameter: "humidity", operator: "less_than", value: 40 },
          isActive: false,
        },
        { Authorization: `Bearer ${tokenA}` }
      );
      assert.equal(wfRes.status, 200);
      assert.equal(wfRes.data.success, true);
      assert.equal(wfRes.data.message, "Workflow updated successfully");
      assert.ok(capturedWorkflowUpdateArgs.update.$set);
      assert.equal(capturedWorkflowUpdateArgs.update.$set.name, "Updated Rule");
      assert.equal("userId" in capturedWorkflowUpdateArgs.update.$set, false);

      const devRes = await request(
        "PUT",
        `/api/devices/${ownedDeviceMongoId}`,
        { name: "Updated Device", status: "online" },
        { Authorization: `Bearer ${tokenA}` }
      );
      assert.equal(devRes.status, 200);
      assert.equal(devRes.data.success, true);
      assert.equal(devRes.data.message, "Device updated successfully");
      assert.ok(capturedDeviceUpdateArgs.update.$set);
      assert.equal(capturedDeviceUpdateArgs.update.$set.name, "Updated Device");
    });
  } finally {
    User.findOne = origUserFindOne;
    User.create = origUserCreate;
    Device.findOne = origDeviceFindOne;
    Device.findOneAndUpdate = origDeviceFindOneAndUpdate;
    Telemetry.create = origTelemetryCreate;
    TelemetryQuota.findOneAndUpdate = origQuotaFindOneAndUpdate;
    Workflow.find = origWorkflowFind;
    Workflow.findOne = origWorkflowFindOne;
    Workflow.create = origWorkflowCreate;
    Workflow.findOneAndUpdate = origWorkflowFindOneAndUpdate;
    Alert.find = origAlertFind;

    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Input validation test runner crashed:", err);
  process.exit(1);
});
