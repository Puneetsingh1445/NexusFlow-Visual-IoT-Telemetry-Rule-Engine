
/**
 * Telemetry Validators — Zod schemas for sensor readings.
 *
 * Rules:
 * - deviceId is always required.
 * - At least one sensor reading (temperature, humidity, or pressure) is required.
 * - Each reading must be within a physically realistic range.
 * - Timestamp is optional (defaults to now on the server side).
 *
 * Note: We use z.coerce.number() instead of z.number() because HTTP request
 * bodies sometimes carry numbers as strings. z.coerce converts "23.5" → 23.5.
 */

import z from "zod";
import {
  SENSOR_BOUNDS,
  createFiniteNumberSchema,
  deviceIdSchema,
} from "./common.validators.js";

// ─────────────────────────────────────────────
// TELEMETRY CREATE SCHEMA
// ─────────────────────────────────────────────
export const createTelemetrySchema = z
  .object({
    // Device identifier (string, not MongoDB ObjectId)
    deviceId: deviceIdSchema,

    // Temperature: physically realistic range -100°C to 200°C
    temperature: createFiniteNumberSchema({
      typeError: "Temperature must be a number",
      finiteError: "Temperature must be a finite number",
      min: SENSOR_BOUNDS.temperature.min,
      minError: `Temperature cannot be below ${SENSOR_BOUNDS.temperature.min}°C`,
      max: SENSOR_BOUNDS.temperature.max,
      maxError: `Temperature cannot exceed ${SENSOR_BOUNDS.temperature.max}°C`,
    }).optional(),

    // Humidity: 0% to 100%
    humidity: createFiniteNumberSchema({
      typeError: "Humidity must be a number",
      finiteError: "Humidity must be a finite number",
      min: SENSOR_BOUNDS.humidity.min,
      minError: `Humidity cannot be below ${SENSOR_BOUNDS.humidity.min}%`,
      max: SENSOR_BOUNDS.humidity.max,
      maxError: `Humidity cannot exceed ${SENSOR_BOUNDS.humidity.max}%`,
    }).optional(),

    // Pressure: finite non-negative number (hPa)
    pressure: createFiniteNumberSchema({
      typeError: "Pressure must be a number",
      finiteError: "Pressure must be a finite number",
      min: SENSOR_BOUNDS.pressure.min,
      minError: "Pressure cannot be negative",
    }).optional(),

    // Optional timestamp — rejects null, booleans, and oversized strings
    timestamp: z
      .union(
        [
          z
            .string()
            .trim()
            .min(1, "Timestamp cannot be empty")
            .max(64, "Timestamp must not exceed 64 characters"),
          z.number().finite("Timestamp must be a finite number"),
          z.date(),
        ],
        { error: "Timestamp must be a valid date string, epoch number, or Date" }
      )
      .pipe(z.coerce.date({ error: "Timestamp must be a valid date" }))
      .optional(),
  })
  .strict()
  // Cross-field rule: at least one sensor reading must be present
  .refine(
    (data) =>
      data.temperature !== undefined ||
      data.humidity !== undefined ||
      data.pressure !== undefined,
    {
      message:
        "At least one sensor reading is required (temperature, humidity, or pressure)",
      // We point the error at the top level since it spans multiple fields
      path: [],
    }
  );
