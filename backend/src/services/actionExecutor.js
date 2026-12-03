
/**
 * actionExecutor.js — Executes the action when a workflow condition is matched.
 *
 * WHAT CHANGED:
 * - Alert.create() includes userId — the alert inherits ownership from
 *   the workflow that triggered it.
 * - Real-time alerts are emitted only to the owner's user-specific room
 *   (`user:${workflow.userId}`) instead of broadcasting globally.
 * - Missing workflow.userId is rejected safely without global fallback.
 *
 * WHAT IS UNCHANGED:
 * - The alert message format is identical.
 * - The webhook branch is entirely unchanged.
 * - Error handling structure is identical.
 */

import Alert from "../models/Alert.js";
import sendWebhook from "./webhookService.js";

const executeAction = async (workflow, reading, io = null) => {
  try {

    // ─────────────────────────────────────────
    // ACTION 1: ALERT
    // ─────────────────────────────────────────
    if (workflow.action === "alert") {
      if (!workflow?.userId) {
        console.error("Alert action failed: workflow.userId is missing");
        return {
          success: false,
          action: "alert",
          message: "Workflow owner (userId) is missing",
        };
      }

      const parameter = workflow.condition.parameter;
      const actualValue = reading[parameter];
      const threshold = workflow.condition.value;

      const message = `${parameter} is ${actualValue}. Condition: ${parameter} ${workflow.condition.operator} ${threshold}.`;

      // Save alert in MongoDB — includes userId inherited from the workflow
      const alert = await Alert.create({
        deviceId: reading.deviceId,
        workflowId: workflow._id,
        workflowName: workflow.name,
        message,
        severity: "high",
        sensorData: reading,
        userId: workflow.userId, // ← ownership recorded here
      });

      // Emit real-time alert only to the workflow owner's Socket.IO room
      if (io) {
        const userRoom = `user:${workflow.userId}`;
        io.to(userRoom).emit("newAlert", alert);
        console.log("Real-time alert emitted to room:", userRoom, "Alert:", alert._id);
      }

      return {
        success: true,
        action: "alert",
        message: "Alert created successfully",
        alert,
      };
    }

    // ─────────────────────────────────────────
    // ACTION 2: WEBHOOK  (unchanged)
    // ─────────────────────────────────────────
    if (workflow.action === "webhook") {
      if (!workflow.webhookUrl) {
        return {
          success: false,
          action: "webhook",
          message: "Webhook URL is missing",
        };
      }

      const webhookResult = await sendWebhook(workflow.webhookUrl, {
        deviceId: reading.deviceId,
        workflowId: workflow._id,
        workflowName: workflow.name,
        message: "Workflow condition matched",
        condition: workflow.condition,
        sensorData: reading,
        triggeredAt: new Date().toISOString(),
      });

      return {
        success: webhookResult.success,
        action: "webhook",
        message: webhookResult.message,
        statusCode: webhookResult.statusCode,
        response: webhookResult.response,
      };
    }

    // Unsupported action type
    return {
      success: false,
      message: "Unsupported workflow action",
    };

  } catch (error) {
    console.error("Action execution failed:", error.message);

    return {
      success: false,
      message: error.message,
    };
  }
};

export default executeAction;
