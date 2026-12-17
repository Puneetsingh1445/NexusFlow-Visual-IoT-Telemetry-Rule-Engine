
/**
 * telemetryController.js — Sensor data ingestion and retrieval.
 *
 * WHAT CHANGED from the original:
 * - Manual validation for deviceId and sensor presence removed (Zod handles it).
 * - Device lookup now also checks userId — prevents posting telemetry to
 *   another user's device.
 * - Telemetry is saved with userId for direct ownership filtering.
 * - evaluateWorkflows now receives userId so the rule engine only evaluates
 *   the authenticated user's workflows.
 * - next(error) is used instead of inline 500 responses.
 *
 * WHAT IS UNCHANGED:
 * - Device status update (lastSeen, status = "online") is identical.
 * - Socket.IO workflow evaluation pipeline is identical.
 */

import Telemetry from "../models/Telemetry.js";
import Device from "../models/Device.js";
import evaluateWorkflows from "../services/workflowEvaluator.js";
import ApiError from "../errors/ApiError.js";
import { getTelemetryRetentionDays } from "../config/telemetryPolicy.js";

// ─────────────────────────────────────────────
// CREATE TELEMETRY (Receive sensor readings)
// ─────────────────────────────────────────────
export const createTelemetry = async (req, res, next) => {
  try {
    // req.body is already validated by createTelemetrySchema
    const { temperature, humidity, pressure } = req.body;

    // Trusted device context attached by deviceAuthMiddleware (resolved from MongoDB)
    const authenticatedDevice = req.device;
    if (!authenticatedDevice || !authenticatedDevice.userId || !authenticatedDevice.deviceId) {
      return next(new ApiError(401, "Device authentication is required."));
    }

    // Defense-in-depth: ensure the submitted deviceId matches the authenticated device
    if (req.body.deviceId !== authenticatedDevice.deviceId) {
      return next(
        new ApiError(403, "Device API key is not authorized for the specified deviceId.")
      );
    }

    const userId = authenticatedDevice.userId;
    const deviceId = authenticatedDevice.deviceId;

    // Load the authenticated device record to update its online status and lastSeen
    const device = await Device.findOne({ deviceId: authenticatedDevice.deviceId, userId });

    if (!device) {
      return next(
        new ApiError(
          404,
          "Device not found. Make sure the device belongs to your account."
        )
      );
    }

    // Save telemetry — include userId resolved from the authenticated device record
    const retentionDays = getTelemetryRetentionDays();
    const telemetry = await Telemetry.create({
      deviceId,
      temperature,
      humidity,
      pressure,
      userId, // ← ownership recorded here
      ...(retentionDays > 0
        ? { expiresAt: new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000) }
        : {}),
    });

    // Notify only the authenticated device owner's private room, and only after
    // MongoDB has successfully created the telemetry document.
    const io = req.app?.get?.("io");
    if (io && typeof io.to === "function") {
      const telemetryPayload = {
        deviceId: telemetry.deviceId,
        temperature: telemetry.temperature,
        humidity: telemetry.humidity,
        ...(telemetry.pressure !== undefined ? { pressure: telemetry.pressure } : {}),
        timestamp: telemetry.timestamp,
      };

      io.to(`user:${userId}`).emit("newTelemetry", telemetryPayload);
    }

    // Update the device's last-seen timestamp and online status
    device.lastSeen = telemetry.timestamp;
    device.status = "online";
    await device.save();

    // Evaluate active workflows for this device + user combination
    // Passing userId ensures workflows from other users are never triggered
    await evaluateWorkflows(
      { deviceId, temperature, humidity, pressure, userId },
      io
    );

    return res.status(201).json({
      success: true,
      message: "Telemetry received successfully",
      data: {
        _id: telemetry._id,
        deviceId: telemetry.deviceId,
        timestamp: telemetry.timestamp,
      },
    });

  } catch (error) {
    return next(error);
  }
};

// ─────────────────────────────────────────────
// GET DEVICE TELEMETRY
// ─────────────────────────────────────────────
export const getDeviceTelemetry = async (req, res, next) => {
  try {
    const { deviceId } = req.params; // already validated by Zod
    const userId = req.user.userId;

    // Filter by BOTH deviceId and userId — no cross-user data leakage
    const telemetry = await Telemetry.find({ deviceId, userId })
      .sort({ timestamp: -1 })
      .limit(100);

    return res.status(200).json({
      success: true,
      count: telemetry.length,
      data: telemetry,
    });

  } catch (error) {
    return next(error);
  }
};
