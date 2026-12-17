
import express from "express";
import { createTelemetry, getDeviceTelemetry } from "../controllers/telemetryController.js";
import authMiddleware from "../middleware/authMiddleware.js";
import deviceAuthMiddleware from "../middleware/deviceAuthMiddleware.js";
import { validate } from "../middleware/validate.js";
import { apiLimiter, telemetryLimiter } from "../middleware/rateLimiter.js";
import telemetryDeviceQuota from "../middleware/telemetryDeviceQuota.js";
import { createTelemetrySchema } from "../validators/telemetry.validators.js";
import { deviceIdParamSchema } from "../validators/alert.validators.js";

const router = express.Router();

// POST /api/telemetry — Receive sensor readings (rate limit → device API key auth → validate body → controller)
router.post(
  "/",
  telemetryLimiter,
  deviceAuthMiddleware,
  validate(createTelemetrySchema),
  telemetryDeviceQuota,
  createTelemetry
);

// GET /api/telemetry/:deviceId — Fetch readings for a specific device (rate limit → user JWT auth → validate params → controller)
router.get(
  "/:deviceId",
  apiLimiter,
  authMiddleware,
  validate(deviceIdParamSchema, "params"),
  getDeviceTelemetry
);

export default router;
