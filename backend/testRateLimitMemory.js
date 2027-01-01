import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import axios from "axios";
import { createRateLimiter } from "./src/middleware/rateLimiter.js";

const app = express();
app.get("/", createRateLimiter({ windowMs: 60_000, limit: 2, namespace: "memory-test" }), (_req, res) => {
  res.status(200).json({ success: true });
});
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

let passed = 0;
let failed = 0;
try {
  console.log("\nRunning In-Memory HTTP Rate-Limit Tests\n");
  const url = `http://127.0.0.1:${server.address().port}/`;
  for (const [label, expected] of [["request one passes", 200], ["request two passes", 200], ["request over limit is blocked", 429]]) {
    try {
      const response = await axios.get(url, { validateStatus: () => true });
      assert.equal(response.status, expected);
      console.log(`  PASS  ${label}`);
      passed++;
    } catch (error) {
      console.error(`  FAIL  ${label}\n        -> ${error?.message || error}`);
      failed++;
    }
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
