/**
 * testWebhookSSRF.js — NexusFlow Webhook SSRF & Workflow Validation Test Suite
 *
 * Usage (from backend/ folder):
 *   node testWebhookSSRF.js
 *
 * Tests all 11 required SSRF and resilience scenarios plus workflow API validation.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import https from "node:https";
import http from "node:http";
import tls from "node:tls";
import axios from "axios";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "nexusflow-ssrf-test-secret-key-123456";
}

import sendWebhook, {
  isRestrictedIp,
  validateWebhookUrl,
  createPinnedLookup,
} from "./src/services/webhookService.js";
import executeAction from "./src/services/actionExecutor.js";
import app from "./src/app.js";
import Device from "./src/models/Device.js";
import Workflow from "./src/models/Workflow.js";

// ─── Minimal pure-Node DER X.509 v3 certificate generator for local HTTPS tests ──
function derLen(len) {
  if (len < 128) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derOid(oidStr) {
  const parts = oidStr.split(".").map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    const enc = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      enc.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    out.push(...enc);
  }
  return derTag(0x06, Buffer.from(out));
}

function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function generateSelfSignedCert(commonName) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const spkiDer = publicKey.export({ type: "spki", format: "der" });
  const sha256WithRsa = derTag(0x30, [
    derOid("1.2.840.113549.1.1.11"),
    derTag(0x05, Buffer.alloc(0)),
  ]);

  const nameSeq = derTag(0x30, [
    derTag(0x31, [
      derTag(0x30, [
        derOid("2.5.4.3"),
        derTag(0x0c, Buffer.from(commonName, "utf8")),
      ]),
    ]),
  ]);

  const validity = derTag(0x30, [
    derTag(0x17, Buffer.from("200101000000Z", "ascii")),
    derTag(0x17, Buffer.from("400101000000Z", "ascii")),
  ]);

  // SubjectAltName extension: OID 2.5.29.17 -> SEQUENCE { [2] IMPLICIT IA5String(commonName) }
  const sanValue = derTag(0x30, [derTag(0x82, Buffer.from(commonName, "ascii"))]);
  const sanExt = derTag(0x30, [
    derOid("2.5.29.17"),
    derTag(0x04, sanValue),
  ]);
  const extensions = derTag(0xa3, [derTag(0x30, [sanExt])]);

  const tbsCert = derTag(0x30, [
    derTag(0xa0, [derTag(0x02, Buffer.from([0x02]))]), // version v3
    derTag(0x02, Buffer.from([0x01])),                 // serial 1
    sha256WithRsa,
    nameSeq,
    validity,
    nameSeq,
    spkiDer,
    extensions,
  ]);

  const signature = crypto.sign("sha256", tbsCert, privateKey);
  const certDer = derTag(0x30, [tbsCert, sha256WithRsa, derBitString(signature)]);
  const b64 = certDer.toString("base64").match(/.{1,64}/g).join("\n");

  return {
    certPem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`,
    keyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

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
  const prevAllowed = process.env.WEBHOOK_ALLOWED_HOSTS;
  const prevHttpsProxy = process.env.HTTPS_PROXY;

  process.env.WEBHOOK_ALLOWED_HOSTS = "hooks.example.com";

  console.log("\nRunning Webhook SSRF & Validation Security Tests\n");

  // ── 1-7: Static URL, Allowlist & Restricted IP checks ─────────────────────
  await runTest("1. HTTP URL rejection", async () => {
    const res = await sendWebhook("http://hooks.example.com/hook", { ok: true });
    assert.equal(res.success, false);
    assert.match(res.message, /HTTPS/i);
  });

  await runTest("2. Embedded URL credentials rejection", async () => {
    const res = await sendWebhook("https://user:pass@hooks.example.com/hook", { ok: true });
    assert.equal(res.success, false);
    assert.match(res.message, /credentials/i);
  });

  await runTest("3. Host not in allowlist rejected", async () => {
    const res = await sendWebhook("https://untrusted.example.org/hook", { ok: true });
    assert.equal(res.success, false);
    assert.match(res.message, /not allowed/i);
  });

  await runTest("4. localhost and *.localhost / *.internal rejection (even if in allowlist)", async () => {
    const saved = process.env.WEBHOOK_ALLOWED_HOSTS;
    try {
      process.env.WEBHOOK_ALLOWED_HOSTS = "localhost,sub.localhost,api.internal";
      for (const target of [
        "https://localhost/hook",
        "https://sub.localhost/hook",
        "https://api.internal/hook",
      ]) {
        const res = await sendWebhook(target, { ok: true });
        assert.equal(res.success, false, `${target} must be blocked`);
      }
    } finally {
      process.env.WEBHOOK_ALLOWED_HOSTS = saved;
    }
  });

  await runTest("5. Private IPv4 rejection (10.x, 172.16.x, 192.168.x, 127.x, 0.x)", async () => {
    for (const ip of ["10.0.0.1", "172.16.0.5", "192.168.1.10", "127.0.0.1", "0.0.0.0"]) {
      assert.equal(isRestrictedIp(ip), true, `${ip} must be classified as restricted`);
      const res = await sendWebhook(`https://${ip}/hook`, { ok: true });
      assert.equal(res.success, false);
    }
  });

  await runTest("6. Private IPv6 & IPv4-mapped IPv6 rejection", async () => {
    for (const ip of [
      "::1",
      "::",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "::ffff:7f00:1",
    ]) {
      assert.equal(isRestrictedIp(ip), true, `${ip} must be classified as restricted`);
      const res = await sendWebhook(`https://[${ip}]/hook`, { ok: true });
      assert.equal(res.success, false);
    }
  });

  await runTest("7. Cloud metadata IP rejection (169.254.169.254, fd00:ec2::254, ::ffff:169.254.169.254)", async () => {
    for (const ip of ["169.254.169.254", "fd00:ec2::254", "::ffff:169.254.169.254"]) {
      assert.equal(isRestrictedIp(ip), true, `${ip} must be classified as restricted`);
      const res = await sendWebhook(`https://${ip.includes(":") ? `[${ip}]` : ip}/latest/meta-data/`, {
        ok: true,
      });
      assert.equal(res.success, false);
    }
  });

  // ── 8: DNS resolving to private / metadata IP ─────────────────────────────
  await runTest("8. DNS resolving to a private or metadata IP is rejected before connecting", async () => {
    for (const maliciousIp of [
      { address: "127.0.0.1", family: 4 },
      { address: "169.254.169.254", family: 4 },
      { address: "192.168.1.50", family: 4 },
      { address: "::1", family: 6 },
      { address: "fd00:ec2::254", family: 6 },
    ]) {
      const res = await sendWebhook(
        "https://hooks.example.com/hook",
        { temp: 90 },
        {
          lookupFn: async () => [maliciousIp],
        }
      );
      assert.equal(res.success, false);
      assert.equal(res.message, "Webhook target IP address is not allowed");
    }
  });

  // ── 9-11: Real HTTPS transport tests (public hostname, DNS rebinding, redirect, timeout, >1MB) ──
  const { certPem, keyPem } = generateSelfSignedCert("hooks.example.com");

  let serverMode = "ok";
  let lastRequestHeaders = null;

  const tlsServer = https.createServer({ key: keyPem, cert: certPem }, (req, res) => {
    lastRequestHeaders = req.headers;
    req.resume();

    if (serverMode === "ok") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ internalSecret: "should-not-leak-to-api-client", ok: true }));
      return;
    }

    if (serverMode === "redirect") {
      res.writeHead(302, { Location: "https://169.254.169.254/latest/meta-data/" });
      res.end();
      return;
    }

    if (serverMode === "slow") {
      // Never respond within the 250ms test timeout
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end("too late");
        }
      }, 1500).unref();
      return;
    }

    if (serverMode === "oversized") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("A".repeat(1024 * 1024 + 4096));
      return;
    }
  });

  await new Promise((resolve) => tlsServer.listen(0, "127.0.0.1", resolve));
  const tlsPort = tlsServer.address().port;

  const originalCreateConnection = https.Agent.prototype.createConnection;
  let capturedPinnedIps = [];

  // Route pinned public-IP test sockets to our local TLS server while asserting
  // that httpsAgent's lookup returns ONLY the pre-validated public IP (93.184.216.34).
  https.Agent.prototype.createConnection = function (options, cb) {
    if (options.host === "hooks.example.com") {
      options.lookup(options.host, { all: true }, (err, addresses) => {
        if (err) {
          if (cb) cb(err);
          return;
        }
        capturedPinnedIps.push(addresses[0].address);
      });

      return tls.connect({
        host: "127.0.0.1",
        port: tlsPort,
        servername: options.host,
        ca: certPem,
      });
    }
    return originalCreateConnection.call(this, options, cb);
  };

  try {
    await runTest("9a. Allowed public HTTPS hostname succeeds with proxy:false & omits raw response body", async () => {
      serverMode = "ok";
      capturedPinnedIps = [];
      process.env.HTTPS_PROXY = "http://127.0.0.1:9"; // Must be ignored due to proxy: false

      let lookupCalls = 0;
      const res = await sendWebhook(
        "https://hooks.example.com/hook",
        { event: "alert" },
        {
          lookupFn: async () => {
            lookupCalls++;
            return [{ address: "93.184.216.34", family: 4 }];
          },
        }
      );

      assert.equal(res.success, true);
      assert.equal(res.statusCode, 200);
      assert.equal(res.message, "Webhook sent successfully");
      assert.equal("response" in res, false, "Raw webhook response body must not be returned");
      assert.equal(lookupCalls, 1);
      assert.deepEqual(capturedPinnedIps, ["93.184.216.34"]);
      assert.equal(lastRequestHeaders.host, "hooks.example.com");
    });

    await runTest("9b. DNS rebinding protection: socket uses pinned public IP and never performs a 2nd DNS lookup", async () => {
      serverMode = "ok";
      capturedPinnedIps = [];

      let lookupCount = 0;
      const rebindingLookup = async () => {
        lookupCount++;
        if (lookupCount === 1) {
          return [{ address: "93.184.216.34", family: 4 }];
        }
        // Any second lookup would return loopback!
        return [{ address: "127.0.0.1", family: 4 }];
      };

      const res = await sendWebhook(
        "https://hooks.example.com/rebind-test",
        { event: "rebind" },
        { lookupFn: rebindingLookup }
      );

      assert.equal(res.success, true);
      assert.equal(lookupCount, 1, "DNS lookup must happen exactly once");
      assert.deepEqual(capturedPinnedIps, ["93.184.216.34"]);

      // Also verify createPinnedLookup rejects unexpected hostnames
      const pinned = createPinnedLookup("hooks.example.com", { address: "93.184.216.34", family: 4 });
      await new Promise((resolve) => {
        pinned("evil.example.com", {}, (err) => {
          assert.ok(err, "Pinned lookup must reject mismatched hostnames");
          resolve();
        });
      });
    });

    await runTest("10. Redirect to a private/metadata IP is blocked and not followed", async () => {
      serverMode = "redirect";
      const res = await sendWebhook(
        "https://hooks.example.com/redirect",
        { event: "redirect" },
        {
          lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        }
      );

      assert.equal(res.success, false);
      assert.equal(res.message, "Webhook redirects are not allowed");
      assert.equal(res.message.includes("169.254.169.254"), false);
    });

    await runTest("11a. Timeout handling rejects slow webhook safely without leaking internal details", async () => {
      serverMode = "slow";
      const res = await sendWebhook(
        "https://hooks.example.com/slow",
        { event: "timeout" },
        {
          timeoutMs: 250,
          lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        }
      );

      assert.equal(res.success, false);
      assert.equal(res.message, "Webhook request timed out");
    });

    await runTest("11b. Oversized response (>1 MB) is rejected safely", async () => {
      serverMode = "oversized";
      const res = await sendWebhook(
        "https://hooks.example.com/large",
        { event: "large" },
        {
          lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        }
      );

      assert.equal(res.success, false);
      assert.equal(res.message, "Webhook response exceeded maximum allowed size");
    });

    await runTest("12. actionExecutor does not expose raw webhook response body", async () => {
      serverMode = "ok";
      // Call executeAction with a non-allowlisted URL to verify sanitized failure & no response field
      const result = await executeAction(
        {
          _id: new mongoose.Types.ObjectId().toString(),
          name: "Webhook Test",
          action: "webhook",
          webhookUrl: "https://169.254.169.254/latest/meta-data/",
          condition: { parameter: "temperature", operator: "greater_than", value: 50 },
        },
        { deviceId: "DEV-1", temperature: 90 }
      );

      assert.equal(result.success, false);
      assert.equal("response" in result, false);
      assert.equal(result.message, "Webhook target IP address is not allowed");
    });
  } finally {
    https.Agent.prototype.createConnection = originalCreateConnection;
    await new Promise((resolve) => tlsServer.close(resolve));
  }

  // ── 13: Workflow creation & update API validation ─────────────────────────
  const origDeviceFindOne = Device.findOne.bind(Device);
  const origWorkflowFindOne = Workflow.findOne.bind(Workflow);
  const origWorkflowUpdate = Workflow.findOneAndUpdate.bind(Workflow);

  const restServer = http.createServer(app);
  await new Promise((resolve) => restServer.listen(0, "127.0.0.1", resolve));
  const restUrl = `http://127.0.0.1:${restServer.address().port}`;
  const userId = new mongoose.Types.ObjectId().toString();
  const token = jwt.sign({ userId, role: "user" }, process.env.JWT_SECRET, { expiresIn: "1h" });

  Device.findOne = async () => ({ deviceId: "DEV-1", userId });

  try {
    await runTest("13a. Workflow creation rejects SSRF / unallowlisted webhook URLs", async () => {
      for (const badUrl of [
        "http://hooks.example.com/hook",
        "https://169.254.169.254/latest/meta-data/",
        "https://localhost/hook",
        "https://evil.example.org/hook",
      ]) {
        const res = await axios.post(
          `${restUrl}/api/workflows`,
          {
            name: "Bad Webhook WF",
            deviceId: "DEV-1",
            condition: { parameter: "temperature", operator: "greater_than", value: 80 },
            action: "webhook",
            webhookUrl: badUrl,
          },
          {
            headers: { Authorization: `Bearer ${token}` },
            validateStatus: () => true,
          }
        );
        assert.equal(res.status, 422, `${badUrl} should be rejected with 422`);
      }
    });

    await runTest("13b. Workflow update rejects SSRF webhook URLs and invalid webhook state", async () => {
      const wfId = new mongoose.Types.ObjectId().toString();
      Workflow.findOne = async () => ({
        _id: wfId,
        userId,
        action: "webhook",
        webhookUrl: "https://hooks.example.com/ok",
      });
      Workflow.findOneAndUpdate = async () => ({
        _id: wfId,
        userId,
        action: "webhook",
        webhookUrl: "https://hooks.example.com/updated",
      });

      const badUpdate = await axios.put(
        `${restUrl}/api/workflows/${wfId}`,
        { webhookUrl: "https://127.0.0.1/admin" },
        {
          headers: { Authorization: `Bearer ${token}` },
          validateStatus: () => true,
        }
      );
      assert.equal(badUpdate.status, 422);

      const nullUrlUpdate = await axios.put(
        `${restUrl}/api/workflows/${wfId}`,
        { webhookUrl: null },
        {
          headers: { Authorization: `Bearer ${token}` },
          validateStatus: () => true,
        }
      );
      assert.equal(nullUrlUpdate.status, 422);

      const goodUpdate = await axios.put(
        `${restUrl}/api/workflows/${wfId}`,
        { webhookUrl: "https://hooks.example.com/updated" },
        {
          headers: { Authorization: `Bearer ${token}` },
          validateStatus: () => true,
        }
      );
      assert.equal(goodUpdate.status, 200);
      assert.equal(validateWebhookUrl("https://hooks.example.com/updated").hostname, "hooks.example.com");
    });
  } finally {
    Device.findOne = origDeviceFindOne;
    Workflow.findOne = origWorkflowFindOne;
    Workflow.findOneAndUpdate = origWorkflowUpdate;
    await new Promise((resolve) => restServer.close(resolve));

    if (prevAllowed === undefined) delete process.env.WEBHOOK_ALLOWED_HOSTS;
    else process.env.WEBHOOK_ALLOWED_HOSTS = prevAllowed;

    if (prevHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = prevHttpsProxy;
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("SSRF test runner crashed:", err);
  process.exit(1);
});
