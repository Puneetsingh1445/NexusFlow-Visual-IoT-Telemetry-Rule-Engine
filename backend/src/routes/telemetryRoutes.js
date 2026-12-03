
import express from "express";
import { createTelemetry, getDeviceTelemetry } from "../controllers/telemetryController.js";
import { validate } from "../middleware/validate.js";
import { apiLimiter, telemetryLimiter } from "../middleware/rateLimiter.js";
import { createTelemetrySchema } from "../validators/telemetry.validators.js";
import { deviceIdParamSchema } from "../validators/alert.validators.js";

const router = express.Router();

// POST /api/telemetry — Receive sensor readings (IoT ingestion rate limit → validate body → controller)
router.post("/", telemetryLimiter, validate(createTelemetrySchema), createTelemetry);

// GET /api/telemetry/:deviceId — Fetch readings for a specific device
// validate(deviceIdParamSchema, "params") validates the :deviceId URL segment
router.get("/:deviceId", apiLimiter, validate(deviceIdParamSchema, "params"), getDeviceTelemetry);

export default router;
