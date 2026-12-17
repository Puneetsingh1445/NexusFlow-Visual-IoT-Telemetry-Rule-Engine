/**
 * testEnvConfig.js — NexusFlow Environment Configuration & Startup Validation Tests
 *
 * Usage (from backend/ folder):
 *   node testEnvConfig.js
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { validateEnv } from "./src/config/env.js";
import { getTelemetryRetentionDays } from "./src/config/telemetryPolicy.js";
import Telemetry from "./src/models/Telemetry.js";

const VALID_SECRET = "0123456789abcdef0123456789abcdef";
// Deterministic fixture only; production keys must come from a CSPRNG.
const VALID_PRODUCTION_JWT_SECRET = Buffer.from(
  Array.from({ length: 32 }, (_value, index) => index + 1)
).toString("base64url");

const baseDevEnv = () => ({
  NODE_ENV: "development",
  PORT: "5000",
  JWT_SECRET: VALID_SECRET,
  MONGODB_USER: "atlas_user",
  MONGODB_PASSWORD: "SuperSecretAtlasPassword123!",
  MONGODB_HOST: "cluster0.example.mongodb.net",
});

let passed = 0;
let failed = 0;

function runTest(label, fn) {
  try {
    fn();
    console.log(`  PASS  ${label}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${label}\n        -> ${err?.message || err}`);
    failed++;
  }
}

console.log("\nRunning Environment Validation & Startup Security Tests\n");

runTest("1. Valid development configuration (Atlas fields) passes", () => {
  const cfg = validateEnv(baseDevEnv());
  assert.equal(cfg.nodeEnv, "development");
  assert.equal(cfg.port, 5000);
});

runTest("2. Valid production configuration (MONGODB_URI + CORS) passes", () => {
  const cfg = validateEnv({
    NODE_ENV: "production",
    PORT: "8080",
    JWT_SECRET: VALID_PRODUCTION_JWT_SECRET,
    MONGODB_URI: "mongodb+srv://user:pass@cluster0.example.mongodb.net/nexusflow_db",
    REDIS_URL: "rediss://cache.example.com:6379",
    TRUST_PROXY: "false",
    FRONTEND_URL: "https://app.nexusflow.example",
    CORS_ORIGINS: "https://admin.nexusflow.example",
  });
  assert.equal(cfg.nodeEnv, "production");
  assert.equal(cfg.port, 8080);
  assert.equal(cfg.trustProxy, false);
  assert.deepEqual(cfg.corsOrigins, [
    "https://app.nexusflow.example",
    "https://admin.nexusflow.example",
  ]);
});

runTest("2b. Production requires explicit Redis and proxy trust configuration", () => {
  const productionEnv = {
    NODE_ENV: "production",
    JWT_SECRET: VALID_PRODUCTION_JWT_SECRET,
    MONGODB_URI: "mongodb+srv://user:pass@cluster0.example.mongodb.net/nexusflow_db",
    FRONTEND_URL: "https://app.nexusflow.example",
  };
  assert.throws(() => validateEnv(productionEnv), (error) => {
    assert.match(error.message, /REDIS_URL is required in production/);
    assert.match(error.message, /TRUST_PROXY must be explicitly configured in production/);
    assert.equal(error.message.includes("user:pass"), false);
    return true;
  });

  for (const trustProxy of ["", "true", "-1", "1.5", "guess"]) {
    assert.throws(
      () => validateEnv({
        ...productionEnv,
        REDIS_URL: "redis://localhost:6379",
        TRUST_PROXY: trustProxy,
      }),
      /TRUST_PROXY must be false, 0, or an explicit positive integer hop count/
    );
  }

  for (const trustProxy of ["false", "0", "2"]) {
    const cfg = validateEnv({
      ...productionEnv,
      REDIS_URL: "redis://localhost:6379",
      TRUST_PROXY: trustProxy,
    });
    assert.equal(cfg.trustProxy, trustProxy === "2" ? 2 : false);
  }

  assert.throws(
    () => validateEnv({
      ...productionEnv,
      REDIS_URL: "https://cache.example.com",
      TRUST_PROXY: "false",
    }),
    /REDIS_URL must use redis:\/\/ or rediss:\/\/ and include a host/
  );
});

runTest("2c. Production JWT secret must be canonical base64url with at least 32 decoded bytes", () => {
  const productionEnv = {
    NODE_ENV: "production",
    JWT_SECRET: VALID_PRODUCTION_JWT_SECRET,
    MONGODB_URI: "mongodb+srv://user:pass@cluster0.example.mongodb.net/nexusflow_db",
    REDIS_URL: "redis://localhost:6379",
    TRUST_PROXY: "false",
    FRONTEND_URL: "https://app.nexusflow.example",
  };

  assert.equal(validateEnv(productionEnv).nodeEnv, "production");

  const invalidValues = [
    VALID_SECRET,
    Buffer.alloc(31, 0x5a).toString("base64url"),
    `${VALID_PRODUCTION_JWT_SECRET}=`,
    `${"placeholder-"}${"A".repeat(32)}`,
    "A".repeat(43),
    `${VALID_PRODUCTION_JWT_SECRET}!`,
  ];

  for (const jwtSecret of invalidValues) {
    assert.throws(
      () => validateEnv({ ...productionEnv, JWT_SECRET: jwtSecret }),
      (error) => {
        assert.match(error.message, /JWT_SECRET must be canonical base64url/);
        assert.equal(error.message.includes(jwtSecret), false);
        return true;
      }
    );
  }

  assert.equal(validateEnv({ ...baseDevEnv(), JWT_SECRET: VALID_SECRET }).nodeEnv, "development");
  assert.equal(validateEnv({ ...baseDevEnv(), NODE_ENV: "test", JWT_SECRET: VALID_SECRET }).nodeEnv, "test");
  assert.equal(
    validateEnv({ ...baseDevEnv(), JWT_SECRET: "replace-with-development-only-placeholder" }).nodeEnv,
    "development"
  );
});

runTest("2a. Telemetry retention is disabled by default and opt-in by whole days", () => {
  assert.equal(getTelemetryRetentionDays({}), 0);
  assert.equal(getTelemetryRetentionDays({ TELEMETRY_RETENTION_DAYS: "0" }), 0);
  assert.equal(getTelemetryRetentionDays({ TELEMETRY_RETENTION_DAYS: "30" }), 30);
  assert.equal(validateEnv({
    ...baseDevEnv(),
    TELEMETRY_RETENTION_DAYS: "30",
  }).telemetryRetentionDays, 30);
  assert.equal(validateEnv(baseDevEnv()).telemetryRetentionDays, 0);
  assert.throws(
    () => validateEnv({ ...baseDevEnv(), TELEMETRY_RETENTION_DAYS: "-1" }),
    /TELEMETRY_RETENTION_DAYS must be 0 through 36500 days/
  );
  assert.throws(
    () => validateEnv({ ...baseDevEnv(), TELEMETRY_RETENTION_DAYS: "999999" }),
    /TELEMETRY_RETENTION_DAYS must be 0 through 36500 days/
  );

  const expiresIndex = Telemetry.schema.indexes().find(([keys]) => keys.expiresAt === 1);
  assert.ok(expiresIndex, "TTL index should exist on expiresAt");
  assert.equal(expiresIndex[1].expireAfterSeconds, 0);
  assert.deepEqual(expiresIndex[1].partialFilterExpression, {
    expiresAt: { $type: "date" },
  });
  assert.equal(Telemetry.schema.path("expiresAt").options.select, false);
});

runTest("3. Missing JWT_SECRET fails validation", () => {
  const env = baseDevEnv();
  delete env.JWT_SECRET;
  assert.throws(() => validateEnv(env), /JWT_SECRET is required/);
});

runTest("4. Weak JWT_SECRET (< 32 chars or whitespace) fails without leaking secret", () => {
  const weakSecret = "too-short-secret-123";
  const env = { ...baseDevEnv(), JWT_SECRET: weakSecret };
  assert.throws(
    () => validateEnv(env),
    (err) => {
      assert.match(err.message, /at least 32 characters/);
      assert.equal(err.message.includes(weakSecret), false);
      return true;
    }
  );

  const spaceEnv = { ...baseDevEnv(), JWT_SECRET: " ".repeat(40) };
  assert.throws(() => validateEnv(spaceEnv), /JWT_SECRET is required/);
});

runTest("5. Invalid PORT values are rejected", () => {
  for (const badPort of ["abc", "0", "-1", "65536", "5000.5"]) {
    assert.throws(
      () => validateEnv({ ...baseDevEnv(), PORT: badPort }),
      /PORT must be an integer between 1 and 65535/
    );
  }
});

runTest("6. Invalid NODE_ENV is rejected", () => {
  assert.throws(
    () => validateEnv({ ...baseDevEnv(), NODE_ENV: "staging_invalid" }),
    /NODE_ENV must be one of/
  );
});

runTest("7. Missing or invalid MongoDB URI / credentials fail without leaking secrets", () => {
  const missingEnv = {
    NODE_ENV: "development",
    JWT_SECRET: VALID_SECRET,
  };
  assert.throws(() => validateEnv(missingEnv), /MongoDB configuration is missing/);

  const badUri = "http://user:MySecretMongoPass@cluster0.example.com/db";
  assert.throws(
    () =>
      validateEnv({
        NODE_ENV: "development",
        JWT_SECRET: VALID_SECRET,
        MONGODB_URI: badUri,
      }),
    (err) => {
      assert.match(err.message, /MONGODB_URI must be a valid/);
      assert.equal(err.message.includes("MySecretMongoPass"), false);
      return true;
    }
  );
});

runTest("8. Production CORS configuration rejects missing, wildcard *, or invalid origins", () => {
  assert.throws(
    () =>
      validateEnv({
        ...baseDevEnv(),
        NODE_ENV: "production",
      }),
    /FRONTEND_URL or CORS_ORIGINS must be configured/
  );

  assert.throws(
    () =>
      validateEnv({
        ...baseDevEnv(),
        NODE_ENV: "production",
        CORS_ORIGINS: "*",
      }),
    /wildcard/
  );

  assert.throws(
    () =>
      validateEnv({
        ...baseDevEnv(),
        NODE_ENV: "production",
        FRONTEND_URL: "ftp://app.nexusflow.example",
      }),
    /http:\/\/ or https:\/\//
  );
});

runTest("9. server.js fails fast on startup with weak JWT_SECRET before connecting to DB", () => {
  const result = spawnSync(process.execPath, ["src/server.js"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      JWT_SECRET: "short",
    },
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /JWT_SECRET must be at least 32 characters/);
  assert.equal(result.stdout.includes("MongoDB Connected"), false);
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
