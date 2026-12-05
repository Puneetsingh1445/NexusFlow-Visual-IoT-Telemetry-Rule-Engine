
/**
 * Workflow Validators — Zod schemas for workflow create and update.
 *
 * A workflow ties a device to a condition and an action.
 * Example: "If temperature > 35 on device-001, send an alert."
 *
 * Webhook URL is conditionally required:
 *   - If action === "webhook", webhookUrl must be a valid HTTPS URL.
 *   - If action === "alert", webhookUrl is not needed.
 */

import z from "zod";
import { validateWebhookUrl } from "../services/webhookService.js";
import {
  SENSOR_BOUNDS,
  createFiniteNumberSchema,
  deviceIdSchema,
} from "./common.validators.js";

const CONDITION_PARAMETERS = ["temperature", "humidity", "pressure"];
const CONDITION_OPERATORS = ["greater_than", "less_than", "equal_to"];
const WORKFLOW_ACTIONS = ["alert", "webhook"];
const MAX_WEBHOOK_URL_LENGTH = 2048;

const addSafeWebhookValidation = (data, ctx) => {
  if (typeof data.webhookUrl === "string" && data.webhookUrl.trim() !== "") {
    try {
      validateWebhookUrl(data.webhookUrl);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        path: ["webhookUrl"],
        message: error.message,
      });
    }
  }
};

const webhookUrlSchema = z
  .string({ error: "Webhook URL must be a string" })
  .trim()
  .max(
    MAX_WEBHOOK_URL_LENGTH,
    `Webhook URL must not exceed ${MAX_WEBHOOK_URL_LENGTH} characters`
  )
  .pipe(
    z
      .url({ error: "Webhook URL must be a valid URL" })
      .refine(
        (val) => val.startsWith("https://"),
        "Webhook URL must use HTTPS"
      )
  )
  .optional()
  .nullable();

// ─────────────────────────────────────────────
// CONDITION SUB-SCHEMA (reused in create + update)
// ─────────────────────────────────────────────
const conditionSchema = z
  .object({
    parameter: z.enum(CONDITION_PARAMETERS, {
      error: `Condition parameter must be one of: ${CONDITION_PARAMETERS.join(", ")}`,
    }),

    operator: z.enum(CONDITION_OPERATORS, {
      error: `Operator must be one of: ${CONDITION_OPERATORS.join(", ")}`,
    }),

    value: createFiniteNumberSchema({
      typeError: "Condition value must be a number",
      finiteError: "Condition value must be a finite number",
    }),
  })
  .strict()
  .superRefine((data, ctx) => {
    const bounds = SENSOR_BOUNDS[data.parameter];
    if (!bounds) return;

    if (bounds.min !== undefined && data.value < bounds.min) {
      const unitSuffix =
        data.parameter === "temperature"
          ? "°C"
          : data.parameter === "humidity"
            ? "%"
            : "";
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message:
          data.parameter === "pressure"
            ? "Pressure condition value cannot be negative"
            : `Condition value for ${data.parameter} cannot be below ${bounds.min}${unitSuffix}`,
      });
    }

    if (bounds.max !== undefined && data.value > bounds.max) {
      const unitSuffix =
        data.parameter === "temperature"
          ? "°C"
          : data.parameter === "humidity"
            ? "%"
            : "";
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: `Condition value for ${data.parameter} cannot exceed ${bounds.max}${unitSuffix}`,
      });
    }
  });

// ─────────────────────────────────────────────
// CREATE WORKFLOW SCHEMA
// ─────────────────────────────────────────────
export const createWorkflowSchema = z
  .object({
    name: z
      .string({ error: "Workflow name must be a string" })
      .trim()
      .min(1, "Workflow name is required")
      .max(100, "Workflow name must not exceed 100 characters"),

    description: z
      .string({ error: "Description must be a string" })
      .trim()
      .max(500, "Description must not exceed 500 characters")
      .optional()
      .default(""),

    // The string deviceId (not MongoDB ObjectId) of the target device
    deviceId: deviceIdSchema,

    condition: conditionSchema,

    action: z.enum(WORKFLOW_ACTIONS, {
      error: `Action must be one of: ${WORKFLOW_ACTIONS.join(", ")}`,
    }),

    // Optional webhook URL — validated conditionally below
    webhookUrl: webhookUrlSchema,

    isActive: z
      .boolean({ error: "isActive must be a boolean" })
      .optional()
      .default(true),
  })
  .strict()
  // Cross-field rule: if action is "webhook", webhookUrl must be provided
  .refine(
    (data) => {
      if (data.action === "webhook") {
        return !!data.webhookUrl;
      }
      return true;
    },
    {
      message:
        "A valid HTTPS webhook URL is required when action is set to 'webhook'",
      path: ["webhookUrl"],
    }
  )
  .superRefine(addSafeWebhookValidation);

// ─────────────────────────────────────────────
// UPDATE WORKFLOW SCHEMA  (all fields are optional for partial updates)
// ─────────────────────────────────────────────
export const updateWorkflowSchema = z
  .object({
    name: z
      .string({ error: "Workflow name must be a string" })
      .trim()
      .min(1, "Workflow name cannot be empty")
      .max(100, "Workflow name must not exceed 100 characters")
      .optional(),

    description: z
      .string({ error: "Description must be a string" })
      .trim()
      .max(500, "Description must not exceed 500 characters")
      .optional(),

    condition: conditionSchema.optional(),

    action: z
      .enum(WORKFLOW_ACTIONS, {
        error: `Action must be one of: ${WORKFLOW_ACTIONS.join(", ")}`,
      })
      .optional(),

    webhookUrl: webhookUrlSchema,

    isActive: z
      .boolean({ error: "isActive must be a boolean" })
      .optional(),

    // Explicitly BLOCK immutable/internal fields
    deviceId: z
      .never({ error: "Device ID cannot be changed after creation" })
      .optional(),
    userId: z
      .never({ error: "Ownership cannot be changed" })
      .optional(),
    isConditionActive: z
      .never({ error: "Condition trigger state cannot be modified directly" })
      .optional(),
  })
  .strict()
  .refine(
    (data) => {
      const allowed = [
        "name",
        "description",
        "condition",
        "action",
        "webhookUrl",
        "isActive",
      ];
      return allowed.some((key) => data[key] !== undefined);
    },
    {
      message:
        "At least one field must be provided to update (name, description, condition, action, webhookUrl, or isActive)",
    }
  )
  .refine(
    (data) => {
      if (data.action === "webhook") {
        return !!data.webhookUrl;
      }
      return true;
    },
    {
      message:
        "A valid HTTPS webhook URL is required when action is set to 'webhook'",
      path: ["webhookUrl"],
    }
  )
  .superRefine(addSafeWebhookValidation);
