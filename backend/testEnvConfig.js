/**
 * testEnvConfig.js — NexusFlow Environment Configuration & Startup Validation Tests
 *
 * Usage (from backend/ folder):
 *   node testEnvConfig.js
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { validateEnv } from "./src/config/env.js";

const VALID_SECRET = "0123456789abcdef0123456789abcdef";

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
    JWT_SECRET: VALID_SECRET,
    MONGODB_URI: "mongodb+srv://user:pass@cluster0.example.mongodb.net/nexusflow_db",
    FRONTEND_URL: "https://app.nexusflow.example",
    CORS_ORIGINS: "https://admin.nexusflow.example",
  });
  assert.equal(cfg.nodeEnv, "production");
  assert.equal(cfg.port, 8080);
  assert.deepEqual(cfg.corsOrigins, [
    "https://app.nexusflow.example",
    "https://admin.nexusflow.example",
  ]);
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
