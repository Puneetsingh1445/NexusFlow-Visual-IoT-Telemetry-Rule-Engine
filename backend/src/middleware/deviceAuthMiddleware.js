/**
 * deviceAuthMiddleware.js — Authenticates incoming IoT device requests via API key.
 *
 * Security properties:
 * - Reads the key exclusively from the `x-api-key` HTTP header.
 * - Hashes the incoming key with SHA-256 and looks up the matching Device.
 * - Verifies the stored hash using constant-time comparison (crypto.timingSafeEqual).
 * - Resolves the device's owner `userId` strictly from MongoDB (never from req.body).
 * - Prevents one device from submitting telemetry for another device's `deviceId`.
 * - Never logs raw API keys or hashes.
 */

import Device from "../models/Device.js";
import {
  constantTimeHashMatch,
  hashDeviceApiKey,
  isValidDeviceApiKeyFormat,
} from "../utils/deviceApiKey.js";

const deviceAuthMiddleware = async (req, res, next) => {
  try {
    const rawKey = req.get("x-api-key");

    if (!rawKey || typeof rawKey !== "string" || rawKey.trim() === "") {
      return res.status(401).json({
        success: false,
        message: "Access denied. Please provide a valid device API key.",
      });
    }

    const trimmedKey = rawKey.trim();

    if (!isValidDeviceApiKeyFormat(trimmedKey)) {
      return res.status(401).json({
        success: false,
        message: "Invalid device API key.",
      });
    }

    const incomingHash = hashDeviceApiKey(trimmedKey);

    const device = await Device.findOne({ apiKeyHash: incomingHash }).select(
      "+apiKeyHash"
    );

    if (
      !device ||
      !device.apiKeyHash ||
      !constantTimeHashMatch(incomingHash, device.apiKeyHash)
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid device API key.",
      });
    }

    if (!device.userId) {
      return res.status(401).json({
        success: false,
        message: "Device ownership could not be verified.",
      });
    }

    // Prevent one authenticated device from submitting data for a different deviceId
    if (req.body && req.body.deviceId !== undefined) {
      if (
        typeof req.body.deviceId !== "string" ||
        req.body.deviceId.trim() !== device.deviceId
      ) {
        return res.status(403).json({
          success: false,
          message: "Device API key is not authorized for the specified deviceId.",
        });
      }
    }

    req.device = {
      _id: device._id,
      deviceId: device.deviceId,
      userId: device.userId,
      name: device.name,
    };

    return next();
  } catch (error) {
    return next(error);
  }
};

export default deviceAuthMiddleware;
