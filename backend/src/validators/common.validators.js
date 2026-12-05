import z from "zod";

// A valid MongoDB ObjectId is exactly 24 hexadecimal characters
export const MONGO_ID_REGEX = /^[a-fA-F0-9]{24}$/;

// Allowed characters for user-supplied device identifiers
export const DEVICE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const DEVICE_ID_MAX_LENGTH = 64;

// Shared sensor parameter bounds aligned with Telemetry model & analytics units
export const SENSOR_BOUNDS = Object.freeze({
  temperature: { min: -100, max: 200 },
  humidity: { min: 0, max: 100 },
  pressure: { min: 0 },
});

/**
 * Reusable string schema for user-supplied device identifiers (deviceId).
 */
export const deviceIdSchema = z
  .string({ error: "Device ID must be a string" })
  .trim()
  .min(1, "Device ID is required")
  .max(DEVICE_ID_MAX_LENGTH, `Device ID must not exceed ${DEVICE_ID_MAX_LENGTH} characters`)
  .regex(
    DEVICE_ID_REGEX,
    "Device ID must only contain letters, numbers, hyphens, or underscores"
  );

/**
 * Reusable MongoDB ObjectId string schema with customizable error wording.
 */
export const createMongoIdSchema = (
  typeLabel = "ID",
  formatLabel = "ID"
) =>
  z
    .string({ error: `${typeLabel} must be a string` })
    .regex(
      MONGO_ID_REGEX,
      `Invalid ${formatLabel} format — must be a 24-character hex string`
    );

/**
 * Strict finite-number schema supporting finite numbers and trimmed numeric strings,
 * while rejecting NaN, Infinity, -Infinity, empty strings, null, booleans, and objects.
 */
export const createFiniteNumberSchema = ({
  typeError = "Value must be a number",
  finiteError = "Value must be a finite number",
  min,
  minError,
  max,
  maxError,
} = {}) => {
  let numSchema = z.number({ error: typeError }).finite(finiteError);

  if (min !== undefined) {
    numSchema = numSchema.min(min, minError);
  }
  if (max !== undefined) {
    numSchema = numSchema.max(max, maxError);
  }

  return z.preprocess((val) => {
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed === "") return val;
      return Number(trimmed);
    }
    return val;
  }, numSchema);
};
