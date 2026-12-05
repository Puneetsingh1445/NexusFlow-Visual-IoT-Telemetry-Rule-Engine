
/**
 * Alert Validators — Zod schemas for alert route parameters.
 *
 * Alert creation is handled internally by the rule engine (not via API),
 * so we only need to validate the route parameters used for
 * read, mark-as-read, and delete operations.
 */

import z from "zod";
import { createMongoIdSchema, deviceIdSchema } from "./common.validators.js";

// ─────────────────────────────────────────────
// MONGODB OBJECTID PARAM SCHEMA
// Used for routes like PATCH /api/alerts/:id and DELETE /api/alerts/:id
// ─────────────────────────────────────────────
export const alertIdParamSchema = z
  .object({
    id: createMongoIdSchema("Alert ID", "alert ID"),
  })
  .strict();

// ─────────────────────────────────────────────
// DEVICE ID PARAM SCHEMA
// Used for GET /api/alerts/device/:deviceId and GET /api/telemetry/:deviceId
// ─────────────────────────────────────────────
export const deviceIdParamSchema = z
  .object({
    deviceId: deviceIdSchema,
  })
  .strict();

// ─────────────────────────────────────────────
// WORKFLOW / DEVICE / GENERIC OBJECTID PARAM SCHEMA
// ─────────────────────────────────────────────
export const mongoIdParamSchema = z
  .object({
    id: createMongoIdSchema("ID", "ID"),
  })
  .strict();
