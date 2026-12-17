
/**
 * Auth Validators — Zod schemas for user registration and login.
 *
 * These run BEFORE the controller, so the controller can trust
 * that req.body contains clean, validated data.
 */

import z from "zod";

const BCRYPT_MAX_PASSWORD_BYTES = 72;
const passwordFitsBcrypt = (password) =>
  Buffer.byteLength(password, "utf8") <= BCRYPT_MAX_PASSWORD_BYTES;
const BCRYPT_PASSWORD_LENGTH_ERROR =
  `Password must not exceed ${BCRYPT_MAX_PASSWORD_BYTES} UTF-8 bytes`;

// ─────────────────────────────────────────────
// REGISTER SCHEMA
// ─────────────────────────────────────────────
export const registerSchema = z
  .object({
    // Name: required, non-empty string, max 100 chars
    name: z
      .string({ error: "Name must be a string" })
      .trim()
      .min(1, "Name is required")
      .max(100, "Name must not exceed 100 characters"),

    // Email: must be a valid email format, max 254 chars (RFC 5321)
    email: z
      .email({ error: "Please provide a valid email address" })
      .trim()
      .max(254, "Email must not exceed 254 characters")
      .toLowerCase(),

    // Password: minimum 8 characters, at least one number and one letter
    password: z
      .string({ error: "Password must be a string" })
      .min(8, "Password must be at least 8 characters")
      .max(128, "Password is too long")
      .refine(passwordFitsBcrypt, BCRYPT_PASSWORD_LENGTH_ERROR)
      .refine(
        (val) => /[0-9]/.test(val),
        "Password must contain at least one number"
      )
      .refine(
        (val) => /[a-zA-Z]/.test(val),
        "Password must contain at least one letter"
      ),
  })
  .strict();

// ─────────────────────────────────────────────
// LOGIN SCHEMA
// ─────────────────────────────────────────────
export const loginSchema = z
  .object({
    // Email must be a valid format
    email: z
      .email({ error: "Please provide a valid email address" })
      .trim()
      .max(254, "Email must not exceed 254 characters")
      .toLowerCase(),

    // Password only needs to be a non-empty bounded string at login
    password: z
      .string({ error: "Password must be a string" })
      .min(1, "Password is required")
      .max(128, "Password is too long")
      .refine(passwordFitsBcrypt, BCRYPT_PASSWORD_LENGTH_ERROR),
  })
  .strict();
