import assert from "node:assert/strict";
import http from "node:http";
import axios from "axios";
import mongoose from "mongoose";
import { generateDeviceApiKeyPair } from "./src/utils/deviceApiKey.js";

process.env.JWT_SECRET ||= "nexusflow-quota-test-secret-key-123456";
process.env.TELEMETRY_DEVICE_QUOTA_MAX = "2";
process.env.TELEMETRY_DEVICE_QUOTA_WINDOW_MS = "60000";
process.env.TELEMETRY_RETENTION_DAYS = "2";

const { default: app } = await import("./src/app.js");
const { default: Device } = await import("./src/models/Device.js");
const { default: Telemetry } = await import("./src/models/Telemetry.js");
const { default: TelemetryQuota } = await import("./src/models/TelemetryQuota.js");
const { default: Workflow } = await import("./src/models/Workflow.js");
const { consumeDeviceQuota } = await import("./src/middleware/telemetryDeviceQuota.js");
const { getTelemetryRetentionDays } = await import("./src/config/telemetryPolicy.js");

const userId = new mongoose.Types.ObjectId().toString();
const devices = ["quota-device-a", "quota-device-b", "quota-retention-disabled"].map((deviceId) => {
  const { rawKey, keyHash } = generateDeviceApiKeyPair();
  return {
    _id: new mongoose.Types.ObjectId().toString(),
    userId,
    deviceId,
    rawKey,
    apiKeyHash: keyHash,
    status: "offline",
    save: async function () { return this; },
  };
});

const quotaBuckets = new Map();
const telemetryRows = [];
let quotaStoreUnavailable = false;
const originalDeviceFindOne = Device.findOne.bind(Device);
const originalTelemetryCreate = Telemetry.create.bind(Telemetry);
const originalQuotaFindOneAndUpdate = TelemetryQuota.findOneAndUpdate.bind(TelemetryQuota);
const originalWorkflowFind = Workflow.find.bind(Workflow);

Device.findOne = (query) => {
  const found = devices.find((device) =>
    (query.apiKeyHash && query.apiKeyHash === device.apiKeyHash) ||
    (query.deviceId === device.deviceId && String(query.userId) === String(device.userId))
  ) || null;
  const promise = Promise.resolve(found);
  promise.select = async () => found;
  return promise;
};

TelemetryQuota.findOneAndUpdate = async (filter, update, options) => {
  if (quotaStoreUnavailable) throw new Error("quota backend unavailable");
  let bucket = quotaBuckets.get(filter._id);
  if (!bucket && options.upsert) {
    bucket = { _id: filter._id, count: 0, ...update.$setOnInsert };
    quotaBuckets.set(filter._id, bucket);
  }
  if (!bucket) return null;
  bucket.count += update.$inc.count;
  return bucket;
};

Telemetry.create = async (doc) => {
  const row = { _id: new mongoose.Types.ObjectId().toString(), ...doc, timestamp: new Date() };
  telemetryRows.push(row);
  return row;
};
Workflow.find = async () => [];

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const request = (device, body) => axios.post(`${baseUrl}/api/telemetry`, body, {
  headers: { "x-api-key": device.rawKey },
  validateStatus: () => true,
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

try {
  console.log("\nRunning Per-Device Telemetry Quota Tests\n");

  await test("Retention is enabled only by the configured positive day value", async () => {
    assert.equal(getTelemetryRetentionDays(), 2);
  });

  await test("Disabled retention leaves new telemetry without expiresAt", async () => {
    process.env.TELEMETRY_RETENTION_DAYS = "0";
    try {
      const response = await request(devices[2], {
        deviceId: devices[2].deviceId,
        temperature: 20,
      });
      assert.equal(response.status, 201);
      assert.equal(Object.hasOwn(telemetryRows.at(-1), "expiresAt"), false);
    } finally {
      process.env.TELEMETRY_RETENTION_DAYS = "2";
    }
  });

  await test("Invalid telemetry does not consume a device quota slot", async () => {
    const invalid = await request(devices[0], { deviceId: devices[0].deviceId });
    assert.equal(invalid.status, 422);
    const first = await request(devices[0], { deviceId: devices[0].deviceId, temperature: 22 });
    assert.equal(first.status, 201);
    assert.ok(telemetryRows.at(-1).expiresAt instanceof Date);
  });

  await test("Quota returns HTTP 429 at its limit and is independent per device", async () => {
    const second = await request(devices[0], { deviceId: devices[0].deviceId, humidity: 50 });
    const blocked = await request(devices[0], { deviceId: devices[0].deviceId, temperature: 23 });
    assert.equal(second.status, 201);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers["retry-after"]) > 0);

    const independent = await request(devices[1], { deviceId: devices[1].deviceId, temperature: 24 });
    assert.equal(independent.status, 201);
  });

  await test("Quota identity and telemetry device ID come from authenticated device", async () => {
    const mismatch = await request(devices[1], { deviceId: devices[0].deviceId, temperature: 25 });
    assert.equal(mismatch.status, 403);
    const record = telemetryRows.find((row) => row.deviceId === devices[1].deviceId);
    assert.equal(String(record.userId), userId);
  });

  await test("Quota-store errors fail closed with HTTP 503", async () => {
    quotaStoreUnavailable = true;
    const unavailable = await request(devices[1], { deviceId: devices[1].deviceId, temperature: 26 });
    quotaStoreUnavailable = false;
    assert.equal(unavailable.status, 503);
    assert.equal(telemetryRows.filter((row) => row.temperature === 26).length, 0);
  });

  await test("Atomic per-device increments enforce the cap under concurrent calls", async () => {
    const concurrentModel = {
      counts: new Map(),
      async findOneAndUpdate(filter, update) {
        const count = (this.counts.get(filter._id) || 0) + update.$inc.count;
        this.counts.set(filter._id, count);
        return { _id: filter._id, count };
      },
    };
    const outcomes = await Promise.all(Array.from({ length: 12 }, () =>
      consumeDeviceQuota({
        device: { _id: "parallel-device-id", deviceId: "parallel-device" },
        now: 1_800_000_000_000,
        quotaModel: concurrentModel,
      })
    ));
    assert.equal(outcomes.filter((outcome) => outcome.allowed).length, 2);
    assert.equal(concurrentModel.counts.values().next().value, 12);
  });

  await test("Concurrent initial bucket upsert duplicate is retried as one atomic increment", async () => {
    let attempts = 0;
    const racedModel = {
      async findOneAndUpdate(_filter, _update, options) {
        attempts++;
        if (options.upsert) {
          const duplicate = new Error("duplicate key");
          duplicate.code = 11000;
          throw duplicate;
        }
        return { count: 1 };
      },
    };
    const outcome = await consumeDeviceQuota({
      device: { _id: "raced-device-id", deviceId: "raced-device" },
      now: 1_800_000_000_000,
      quotaModel: racedModel,
    });
    assert.equal(outcome.allowed, true);
    assert.equal(attempts, 2);
  });
} finally {
  Device.findOne = originalDeviceFindOne;
  Telemetry.create = originalTelemetryCreate;
  TelemetryQuota.findOneAndUpdate = originalQuotaFindOneAndUpdate;
  Workflow.find = originalWorkflowFind;
  await new Promise((resolve) => server.close(resolve));
}

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
