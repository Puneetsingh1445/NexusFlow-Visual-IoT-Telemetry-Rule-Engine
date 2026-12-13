/**
 * testDeviceAuth.js — Phase 2 Device API Key & Authentication Test Suite
 *
 * Usage (from backend/ folder):
 *   node testDeviceAuth.js
 *
 * Self-contained: tests cryptographic helpers, Device schema/serialization,
 * POST /api/devices/:id/api-key generation/rotation/ownership/rate-limiting,
 * and deviceAuthMiddleware against in-process Mongoose stubs.
 */

import assert from "node:assert/strict";
import http from "node:http";
import axios from "axios";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "nexusflow-device-auth-test-secret-12345";
}
process.env.RATE_LIMIT_DEVICE_KEY_MAX = "5";

const { default: app } = await import("./src/app.js");
const { default: Device } = await import("./src/models/Device.js");
const { default: deviceAuthMiddleware } = await import(
  "./src/middleware/deviceAuthMiddleware.js"
);
const {
  DEVICE_API_KEY_PREFIX,
  constantTimeHashMatch,
  generateDeviceApiKeyPair,
  hashDeviceApiKey,
  isValidDeviceApiKeyFormat,
} = await import("./src/utils/deviceApiKey.js");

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

  // In-memory stub store simulating the existing MongoDB device record
  const store = {
    _id: DEVICE_MONGO_ID,
    userId: USER_A,
    name: "ESP32 DHT22 Sensor",
    deviceId: "esp32-dht22-001",
    deviceType: "other",
    location: "Wokwi Virtual Lab",
    status: "offline",
    lastSeen: null,
    apiKeyHash: undefined,
    apiKeyPrefix: null,
    apiKeyCreatedAt: null,
  };

  const origFind = Device.find.bind(Device);
  const origFindOne = Device.findOne.bind(Device);
  const origFindOneAndUpdate = Device.findOneAndUpdate.bind(Device);

  const makePublicView = (doc) => {
    const copy = { ...doc };
    delete copy.apiKeyHash;
    return copy;
  };

  Device.find = (query) => ({
    sort: async () => {
      if (String(query.userId) === String(store.userId)) {
        return [makePublicView(store)];
      }
      return [];
    },
  });

  Device.findOne = (query) => {
    const matchByIdAndUser =
      query._id &&
      query.userId &&
      String(query._id) === String(store._id) &&
      String(query.userId) === String(store.userId);

    const matchByHash =
      query.apiKeyHash &&
      typeof store.apiKeyHash === "string" &&
      query.apiKeyHash === store.apiKeyHash;

    const resultWithHash = matchByIdAndUser || matchByHash ? { ...store } : null;
    const publicResult = resultWithHash ? makePublicView(resultWithHash) : null;

    // Support both `await Device.findOne(...)` and `await Device.findOne(...).select("+apiKeyHash")`
    const promise = Promise.resolve(publicResult);
    promise.select = async (fields) => {
      if (typeof fields === "string" && fields.includes("+apiKeyHash")) {
        return resultWithHash;
      }
      return publicResult;
    };
    return promise;
  };

  Device.findOneAndUpdate = async (filter, update) => {
    if (
      String(filter._id) === String(store._id) &&
      String(filter.userId) === String(store.userId)
    ) {
      if (update.$set) {
        Object.assign(store, update.$set);
      }
      return makePublicView(store);
    }
    return null;
  };

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  let firstRawKey = null;
  let secondRawKey = null;

  try {
    console.log(`\nRunning Phase 2 Device Authentication Tests against ${baseUrl}\n`);

    await runTest("1. API key generator creates high-entropy nf_dev_ keys and SHA-256 hashes", async () => {
      const pair1 = generateDeviceApiKeyPair();
      const pair2 = generateDeviceApiKeyPair();

      assert.ok(pair1.rawKey.startsWith(DEVICE_API_KEY_PREFIX));
      assert.equal(isValidDeviceApiKeyFormat(pair1.rawKey), true);
      assert.equal(isValidDeviceApiKeyFormat(pair2.rawKey), true);
      assert.notEqual(pair1.rawKey, pair2.rawKey);
      assert.notEqual(pair1.keyHash, pair1.rawKey);
      assert.equal(pair1.keyHash, hashDeviceApiKey(pair1.rawKey));
      assert.equal(constantTimeHashMatch(pair1.keyHash, pair1.keyHash), true);
      assert.equal(constantTimeHashMatch(pair1.keyHash, pair2.keyHash), false);
      assert.equal(constantTimeHashMatch("not-hex", pair1.keyHash), false);
    });

    await runTest("2. Device Mongoose schema hides apiKeyHash via select:false and toJSON", async () => {
      assert.equal(Device.schema.path("apiKeyHash").options.select, false);

      const doc = new Device({
        userId: USER_A,
        name: "Test",
        deviceId: "test-dev-1",
        deviceType: "other",
        apiKeyHash: "a".repeat(64),
        apiKeyPrefix: "nf_dev_12345678",
      });

      const json = doc.toJSON();
      assert.equal("apiKeyHash" in json, false);
      assert.equal(json.apiKeyPrefix, "nf_dev_12345678");
    });

    await runTest("3. POST /api/devices/:id/api-key requires JWT and validates ObjectId", async () => {
      const noAuth = await axios.post(
        `${baseUrl}/api/devices/${DEVICE_MONGO_ID}/api-key`,
        {},
        { validateStatus: () => true }
      );
      assert.equal(noAuth.status, 401);

      const badId = await axios.post(
        `${baseUrl}/api/devices/invalid-id/api-key`,
        {},
        {
          headers: { Authorization: `Bearer ${tokenA}` },
          validateStatus: () => true,
        }
      );
      assert.equal(badId.status, 422);
    });

    await runTest("4. Cross-user API key generation is rejected with 404", async () => {
      const res = await axios.post(
        `${baseUrl}/api/devices/${DEVICE_MONGO_ID}/api-key`,
        {},
        {
          headers: { Authorization: `Bearer ${tokenB}` },
          validateStatus: () => true,
        }
      );
      assert.equal(res.status, 404);
      assert.equal(store.apiKeyHash, undefined);
    });

    await runTest("5. Owner can generate API key once; only SHA-256 hash is stored", async () => {
      const res = await axios.post(
        `${baseUrl}/api/devices/${DEVICE_MONGO_ID}/api-key`,
        {},
        {
          headers: { Authorization: `Bearer ${tokenA}` },
          validateStatus: () => true,
        }
      );

      assert.equal(res.status, 200);
      assert.equal(res.data.success, true);
      assert.equal(res.data.data.rotated, false);
      assert.equal(res.data.data.deviceId, "esp32-dht22-001");
      assert.equal(isValidDeviceApiKeyFormat(res.data.data.apiKey), true);
      assert.equal("apiKeyHash" in res.data.data, false);

      firstRawKey = res.data.data.apiKey;
      assert.equal(res.data.data.apiKeyPrefix, firstRawKey.slice(0, 15));
      assert.equal(store.apiKeyHash, hashDeviceApiKey(firstRawKey));
      assert.notEqual(store.apiKeyHash, firstRawKey);
    });

    await runTest("6. GET /api/devices and GET /api/devices/:id never expose apiKey or apiKeyHash", async () => {
      const listRes = await axios.get(`${baseUrl}/api/devices`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(listRes.status, 200);
      assert.equal("apiKeyHash" in listRes.data.data[0], false);
      assert.equal("apiKey" in listRes.data.data[0], false);
      assert.equal(listRes.data.data[0].apiKeyPrefix, firstRawKey.slice(0, 15));

      const oneRes = await axios.get(`${baseUrl}/api/devices/${DEVICE_MONGO_ID}`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(oneRes.status, 200);
      assert.equal("apiKeyHash" in oneRes.data.data, false);
      assert.equal("apiKey" in oneRes.data.data, false);
    });

    await runTest("7. Owner can rotate API key and previous key hash is replaced", async () => {
      const res = await axios.post(
        `${baseUrl}/api/devices/${DEVICE_MONGO_ID}/api-key`,
        {},
        {
          headers: { Authorization: `Bearer ${tokenA}` },
          validateStatus: () => true,
        }
      );

      assert.equal(res.status, 200);
      assert.equal(res.data.data.rotated, true);
      secondRawKey = res.data.data.apiKey;
      assert.notEqual(secondRawKey, firstRawKey);
      assert.equal(store.apiKeyHash, hashDeviceApiKey(secondRawKey));
    });

    await runTest("8. deviceAuthMiddleware rejects missing, malformed, JWT, unknown, and rotated keys with 401", async () => {
      const runMiddleware = async (headers, body = {}) => {
        let statusCode = null;
        let jsonBody = null;
        let nextCalled = false;
        let nextErr = null;

        const req = {
          headers,
          body,
          get(name) {
            return this.headers[name.toLowerCase()];
          },
        };
        const res = {
          status(code) {
            statusCode = code;
            return this;
          },
          json(payload) {
            jsonBody = payload;
            return this;
          },
        };

        await deviceAuthMiddleware(req, res, (err) => {
          nextCalled = true;
          nextErr = err || null;
        });

        return { req, statusCode, jsonBody, nextCalled, nextErr };
      };

      // Missing key
      const missing = await runMiddleware({});
      assert.equal(missing.statusCode, 401);
      assert.equal(missing.nextCalled, false);

      // Malformed / JWT passed as API key
      const jwtAttempt = await runMiddleware({ "x-api-key": tokenA });
      assert.equal(jwtAttempt.statusCode, 401);
      assert.equal(jwtAttempt.nextCalled, false);

      // Valid format but unknown key
      const unknown = await runMiddleware({ "x-api-key": generateDeviceApiKeyPair().rawKey });
      assert.equal(unknown.statusCode, 401);
      assert.equal(unknown.nextCalled, false);

      // Rotated-out first key
      const rotatedOut = await runMiddleware({ "x-api-key": firstRawKey });
      assert.equal(rotatedOut.statusCode, 401);
      assert.equal(rotatedOut.nextCalled, false);

      // Mismatched deviceId spoofing attempt -> 403
      const spoofed = await runMiddleware(
        { "x-api-key": secondRawKey },
        { deviceId: "other-device-999", temperature: 25 }
      );
      assert.equal(spoofed.statusCode, 403);
      assert.equal(spoofed.nextCalled, false);

      // Valid active key and matching deviceId -> passes and sets req.device
      const valid = await runMiddleware(
        { "x-api-key": secondRawKey },
        { deviceId: "esp32-dht22-001", temperature: 24.5 }
      );
      assert.equal(valid.nextCalled, true);
      assert.equal(valid.nextErr, null);
      assert.equal(valid.req.device.deviceId, "esp32-dht22-001");
      assert.equal(String(valid.req.device.userId), USER_A);
      assert.equal("apiKeyHash" in valid.req.device, false);
    });

    await runTest("9. deviceKeyLimiter returns 429 after exceeding RATE_LIMIT_DEVICE_KEY_MAX (5)", async () => {
      // 3 calls already happened above (#4? no, #4 was tokenB from same IP, #5, #7 = 3 calls so far)
      // Make calls until 429 triggers
      let got429 = false;
      for (let i = 0; i < 5; i++) {
        const res = await axios.post(
          `${baseUrl}/api/devices/${DEVICE_MONGO_ID}/api-key`,
          {},
          {
            headers: { Authorization: `Bearer ${tokenA}` },
            validateStatus: () => true,
          }
        );
        if (res.status === 429) {
          got429 = true;
          assert.equal(res.data.success, false);
          break;
        }
      }
      assert.equal(got429, true, "Expected 429 rate limit response");
    });
  } finally {
    Device.find = origFind;
    Device.findOne = origFindOne;
    Device.findOneAndUpdate = origFindOneAndUpdate;
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Device auth test runner crashed:", err);
  process.exit(1);
});
