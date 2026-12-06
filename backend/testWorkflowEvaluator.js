/**
 * testWorkflowEvaluator.js — Workflow Evaluator Integration & Security Test Suite
 *
 * Usage (from backend/ folder):
 *   node testWorkflowEvaluator.js
 *
 * Tests against real MongoDB workflows (TEMP-002) while mocking external
 * webhook requests (axios.post) and alert persistence side effects:
 *  1. Retrieves real userId from existing TEMP-002 workflow in MongoDB
 *  2. Runs full evaluation cycle: 75 (reset) -> 95 (trigger) -> 100 (skip duplicate)
 *  3. Verifies workflow updates preserve original userId in MongoDB
 *  4. Verifies missing, null, empty, and invalid userIds fail closed before Workflow.find()
 *  5. Verifies cross-user isolation (different valid ObjectId returns 0 workflows)
 */

import dns from "node:dns";
dns.setServers(["8.8.8.8", "8.8.4.4"]);

import "dotenv/config";
import assert from "node:assert/strict";
import axios from "axios";
import mongoose from "mongoose";

import connectDB from "./src/config/database.js";
import Workflow from "./src/models/Workflow.js";
import Alert from "./src/models/Alert.js";
import evaluateWorkflows from "./src/services/workflowEvaluator.js";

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

const run = async () => {
  await connectDB();

  const origAxiosPost = axios.post.bind(axios);
  const origAlertCreate = Alert.create.bind(Alert);
  const origWorkflowFind = Workflow.find.bind(Workflow);

  const createdAlerts = [];
  let webhookCalls = 0;

  // Mock external HTTP webhooks and Alert persistence to avoid external/DB side effects
  axios.post = async () => {
    webhookCalls++;
    return { status: 200, data: { mocked: true } };
  };
  Alert.create = async (doc) => {
    const mockAlert = {
      _id: new mongoose.Types.ObjectId(),
      ...doc,
      isRead: false,
      createdAt: new Date(),
    };
    createdAlerts.push(mockAlert);
    return mockAlert;
  };

  let targetWorkflow = null;
  let originalConditionActive = null;

  try {
    console.log("\nRunning Workflow Evaluator Integration & Security Tests\n");

    // 1. Retrieve existing owned TEMP-002 workflow and its real userId from MongoDB
    targetWorkflow = await Workflow.findOne({
      deviceId: "TEMP-002",
      userId: { $exists: true, $ne: null },
      isActive: true,
    });

    assert.ok(
      targetWorkflow,
      "Expected an active owned workflow for deviceId 'TEMP-002' in MongoDB"
    );
    assert.ok(targetWorkflow.userId, "TEMP-002 workflow must have a userId");

    const ownerUserId = targetWorkflow.userId;
    const ownerUserIdStr = String(ownerUserId);
    originalConditionActive = targetWorkflow.isConditionActive;

    console.log(
      `Using workflow "${targetWorkflow.name}" (${targetWorkflow._id}) deviceId=${targetWorkflow.deviceId} owner userId=${ownerUserIdStr}\n`
    );

    // 2. Temperature 75 — reset active conditions
    await runTest("1. Temperature 75 resets active condition and preserves userId", async () => {
      const results = await evaluateWorkflows({
        deviceId: targetWorkflow.deviceId,
        temperature: 75,
        userId: ownerUserId,
      });

      const wfResult = results.find(
        (r) => String(r.workflowId) === String(targetWorkflow._id)
      );
      assert.ok(wfResult, "Expected evaluation result for TEMP-002 workflow");
      assert.equal(wfResult.matched, false);
      assert.equal(wfResult.executed, false);
      assert.equal(wfResult.message, "Condition not matched. Workflow reset.");

      const refreshed = await Workflow.findById(targetWorkflow._id);
      assert.equal(refreshed.isConditionActive, false);
      assert.equal(String(refreshed.userId), ownerUserIdStr);
    });

    // 3. Temperature 95 — trigger matching workflows
    await runTest("2. Temperature 95 triggers matching workflow and preserves userId", async () => {
      const alertCountBefore = createdAlerts.length;
      const results = await evaluateWorkflows({
        deviceId: targetWorkflow.deviceId,
        temperature: 95,
        userId: ownerUserIdStr,
      });

      const wfResult = results.find(
        (r) => String(r.workflowId) === String(targetWorkflow._id)
      );
      assert.ok(wfResult, "Expected evaluation result for TEMP-002 workflow");
      assert.equal(wfResult.matched, true);
      assert.equal(wfResult.executed, true);
      assert.equal(wfResult.action, "alert");
      assert.equal(wfResult.execution?.success, true);
      assert.equal(createdAlerts.length, alertCountBefore + 1);
      assert.equal(String(createdAlerts.at(-1).userId), ownerUserIdStr);

      const refreshed = await Workflow.findById(targetWorkflow._id);
      assert.equal(refreshed.isConditionActive, true);
      assert.equal(String(refreshed.userId), ownerUserIdStr);
    });

    // 4. Temperature 100 — skip duplicate actions
    await runTest("3. Temperature 100 skips duplicate action and preserves userId", async () => {
      const alertCountBefore = createdAlerts.length;
      const results = await evaluateWorkflows({
        deviceId: targetWorkflow.deviceId,
        temperature: 100,
        userId: ownerUserIdStr,
      });

      const wfResult = results.find(
        (r) => String(r.workflowId) === String(targetWorkflow._id)
      );
      assert.ok(wfResult, "Expected evaluation result for TEMP-002 workflow");
      assert.equal(wfResult.matched, true);
      assert.equal(wfResult.executed, false);
      assert.equal(
        wfResult.message,
        "Condition already active. Duplicate action skipped."
      );
      assert.equal(createdAlerts.length, alertCountBefore);

      const refreshed = await Workflow.findById(targetWorkflow._id);
      assert.equal(refreshed.isConditionActive, true);
      assert.equal(String(refreshed.userId), ownerUserIdStr);
      assert.equal(webhookCalls, 0, "External webhook requests must not fire");
    });

    // 5. Negative security tests — reject missing, null, empty, invalid userIds before Workflow.find()
    await runTest("4. Missing, null, empty, and invalid userIds fail closed before Workflow.find()", async () => {
      let workflowFindCalls = 0;
      Workflow.find = (...args) => {
        workflowFindCalls++;
        return origWorkflowFind(...args);
      };

      const invalidReadings = [
        { deviceId: "TEMP-002", temperature: 95 },
        { deviceId: "TEMP-002", temperature: 95, userId: undefined },
        { deviceId: "TEMP-002", temperature: 95, userId: null },
        { deviceId: "TEMP-002", temperature: 95, userId: "" },
        { deviceId: "TEMP-002", temperature: 95, userId: "   " },
        { deviceId: "TEMP-002", temperature: 95, userId: "invalid-id" },
        { deviceId: "TEMP-002", temperature: 95, userId: "12bytes12345" },
        { deviceId: "TEMP-002", temperature: 95, userId: { $ne: null } },
        { deviceId: "TEMP-002", temperature: 95, userId: 123456 },
        // Also ensure legacy TEMP001 device cannot be evaluated without valid userId
        { deviceId: "TEMP001", temperature: 95 },
      ];

      for (const badReading of invalidReadings) {
        await assert.rejects(
          () => evaluateWorkflows(badReading),
          /Invalid or missing reading\.userId/i
        );
      }

      assert.equal(
        workflowFindCalls,
        0,
        "Workflow.find() must never execute when reading.userId is missing or invalid"
      );
    });

    // 6. Cross-user isolation check with a different valid ObjectId
    await runTest("5. Different valid userId cannot evaluate TEMP-002 workflows", async () => {
      Workflow.find = origWorkflowFind;
      const otherUserId = new mongoose.Types.ObjectId().toString();
      assert.notEqual(otherUserId, ownerUserIdStr);

      const results = await evaluateWorkflows({
        deviceId: targetWorkflow.deviceId,
        temperature: 95,
        userId: otherUserId,
      });
      assert.deepEqual(results, []);
    });
  } finally {
    Workflow.find = origWorkflowFind;
    Alert.create = origAlertCreate;
    axios.post = origAxiosPost;

    if (targetWorkflow && originalConditionActive !== null) {
      await Workflow.findOneAndUpdate(
        { _id: targetWorkflow._id, userId: targetWorkflow.userId },
        { $set: { isConditionActive: originalConditionActive } }
      );
    }

    await mongoose.disconnect();
  }

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
};

run().catch((err) => {
  console.error("Workflow evaluator test runner crashed:", err);
  process.exit(1);
});
