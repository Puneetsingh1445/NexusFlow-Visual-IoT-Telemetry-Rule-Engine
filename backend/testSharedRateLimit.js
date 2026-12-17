import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import axios from "axios";
import { createRateLimiter } from "./src/middleware/rateLimiter.js";

class SharedTestStore {
  constructor(sharedCounts) {
    this.sharedCounts = sharedCounts;
  }

  init({ windowMs }) {
    this.windowMs = windowMs;
  }

  async increment(key) {
    const now = Date.now();
    let entry = this.sharedCounts.get(key);
    if (!entry || entry.resetTime <= now) {
      entry = { hits: 0, resetTime: now + this.windowMs };
      this.sharedCounts.set(key, entry);
    }
    entry.hits++;
    return { totalHits: entry.hits, resetTime: new Date(entry.resetTime) };
  }

  async decrement(key) {
    const entry = this.sharedCounts.get(key);
    if (entry) entry.hits = Math.max(0, entry.hits - 1);
  }

  async resetKey(key) {
    this.sharedCounts.delete(key);
  }
}

const startApp = async (limiter) => {
  const app = express();
  app.get("/", limiter, (_req, res) => res.status(200).json({ success: true }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
};

const assertRequestStatus = async (url, expected) => {
  const response = await axios.get(url, { validateStatus: () => true });
  assert.equal(response.status, expected);
  return response;
};

const servers = [];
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
  console.log("\nRunning Shared HTTP Rate-Limit Store Tests\n");

  await test("Two limiter instances share a counter and enforce the same limit", async () => {
    const state = new Map();
    const first = await startApp(createRateLimiter({
      windowMs: 60_000,
      limit: 2,
      store: new SharedTestStore(state),
    }));
    const second = await startApp(createRateLimiter({
      windowMs: 60_000,
      limit: 2,
      store: new SharedTestStore(state),
    }));
    servers.push(first.server, second.server);

    await assertRequestStatus(`${first.url}/`, 200);
    await assertRequestStatus(`${first.url}/`, 200);
    const blocked = await assertRequestStatus(`${second.url}/`, 429);
    assert.equal(blocked.data.success, false);
  });

  await test("A rate-limit store error returns 503 instead of allowing the request", async () => {
    const brokenStore = {
      init() {},
      async increment() { throw new Error("simulated store outage"); },
      async decrement() {},
      async resetKey() {},
    };
    const { server, url } = await startApp(createRateLimiter({
      windowMs: 60_000,
      limit: 10,
      store: brokenStore,
    }));
    servers.push(server);

    const response = await assertRequestStatus(`${url}/`, 503);
    assert.equal(response.data.message, "Rate limiting is temporarily unavailable. Please retry shortly.");
  });
} finally {
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
}

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
