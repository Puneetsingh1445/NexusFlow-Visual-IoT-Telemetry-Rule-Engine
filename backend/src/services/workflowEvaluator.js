
/**
 * workflowEvaluator.js — Evaluates active workflows when telemetry arrives.
 *
 * WHAT CHANGED from the original:
 * - The "reading" object now carries a userId field (passed from telemetryController).
 * - The Workflow.find() query now includes userId — only the device owner's
 *   workflows are evaluated. This prevents User B's workflows from being
 *   triggered by User A's telemetry, even if they share the same deviceId string.
 *
 * WHAT IS UNCHANGED:
 * - The entire evaluation loop, condition matching, isConditionActive deduplication,
 *   and executeAction call are identical to the original.
 */

import mongoose from "mongoose";
import Workflow from "../models/Workflow.js";
import evaluateCondition from "./ruleEngine.js";
import executeAction from "./actionExecutor.js";

const MONGO_OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

const normalizeValidUserId = (userId) => {
  if (userId === undefined || userId === null) {
    return null;
  }

  if (typeof userId === "string") {
    const trimmed = userId.trim();
    return MONGO_OBJECT_ID_REGEX.test(trimmed) ? trimmed : null;
  }

  if (
    userId instanceof mongoose.Types.ObjectId ||
    (typeof userId === "object" &&
      userId._bsontype === "ObjectId" &&
      MONGO_OBJECT_ID_REGEX.test(String(userId)))
  ) {
    return userId;
  }

  return null;
};

const evaluateWorkflows = async (reading, io = null) => {
  try {
    if (!reading || typeof reading !== "object") {
      throw new Error("Invalid telemetry reading payload");
    }

    if (typeof reading.deviceId !== "string" || reading.deviceId.trim() === "") {
      throw new Error("Invalid or missing reading.deviceId");
    }

    const validUserId = normalizeValidUserId(reading.userId);
    if (!validUserId) {
      throw new Error(
        "Invalid or missing reading.userId: a valid MongoDB ObjectId is required"
      );
    }

    // reading now contains: { deviceId, temperature, humidity, pressure, userId }
    const workflows = await Workflow.find({
      deviceId: reading.deviceId.trim(),
      userId: validUserId, // ← only evaluate this user's workflows
      isActive: true,
    });

    const results = [];

    for (const workflow of workflows) {
      const matched = evaluateCondition(reading, workflow.condition);

      // CONDITION IS TRUE
      if (matched) {
        // Skip duplicate execution if condition is already flagged as active
        if (workflow.isConditionActive) {
          results.push({
            workflowId: workflow._id,
            workflowName: workflow.name,
            matched: true,
            action: workflow.action,
            executed: false,
            message: "Condition already active. Duplicate action skipped.",
          });

          continue;
        }

        // Mark condition as active to prevent duplicate triggers
        workflow.isConditionActive = true;
        await workflow.save();

        // Execute the configured action (alert or webhook)
        const execution = await executeAction(workflow, reading, io);

        results.push({
          workflowId: workflow._id,
          workflowName: workflow.name,
          matched: true,
          action: workflow.action,
          executed: true,
          execution,
        });
      }

      // CONDITION IS FALSE: reset the active flag so it can trigger again later
      else {
        if (workflow.isConditionActive) {
          workflow.isConditionActive = false;
          await workflow.save();
        }

        results.push({
          workflowId: workflow._id,
          workflowName: workflow.name,
          matched: false,
          action: null,
          executed: false,
          message: "Condition is not matched. Workflow reset.",
        });
      }
    }

    return results;

  } catch (error) {
    console.error("Workflow evaluation failed:", error.message);
    throw error;
  }
};

export default evaluateWorkflows;
