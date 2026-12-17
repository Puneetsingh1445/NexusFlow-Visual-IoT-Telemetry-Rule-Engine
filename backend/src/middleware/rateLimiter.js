/**
 * rateLimiter.js — Reusable Express rate-limiting middleware for NexusFlow.
 *
 * Uses express-rate-limit to protect authentication, telemetry ingestion,
 * and general protected REST routes from brute-force and flood attacks.
 *
 * Limits are configurable via environment variables and fall back to safe
 * defaults for both development and production.
 */

import rateLimit from "express-rate-limit";
import { createRedisRateLimitStore } from "../config/sharedRateLimitStore.js";

const RATE_LIMIT_ERROR_RESPONSE = {
  success: false,
  message: "Too many requests. Please try again later.",
};

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * Factory function to create a standardized rate limiter middleware.
 */
export const createRateLimiter = ({
  windowMs,
  limit,
  namespace,
  store,
  message = RATE_LIMIT_ERROR_RESPONSE,
  ...options
}) => {
  const limiter = rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message,
    passOnStoreError: false,
    ...(store
      ? { store }
      : process.env.NODE_ENV === "production"
        ? { store: createRedisRateLimitStore(`nexusflow:http:${namespace}:`) }
        : {}),
    ...options,
  });

  // Store failures must not fail open. Convert them to a generic 503 instead
  // of allowing traffic through or exposing Redis error details.
  return (req, res, next) => {
    const handleLimiterResult = (error) => {
      if (error) {
        return res.status(503).json({
          success: false,
          message: "Rate limiting is temporarily unavailable. Please retry shortly.",
        });
      }
      return next();
    };

    try {
      return limiter(req, res, handleLimiterResult);
    } catch {
      return handleLimiterResult(new Error("Rate-limit store unavailable"));
    }
  };
};

const isProduction = process.env.NODE_ENV === "production";

// Strict limiter for login & registration to prevent credential brute-forcing
export const authLimiter = createRateLimiter({
  namespace: "auth",
  windowMs: parsePositiveInt(
    process.env.RATE_LIMIT_AUTH_WINDOW_MS,
    15 * 60 * 1000
  ),
  limit: parsePositiveInt(process.env.RATE_LIMIT_AUTH_MAX, 10),
});

// Higher-throughput limiter tailored for IoT device telemetry ingestion
export const telemetryLimiter = createRateLimiter({
  namespace: "telemetry",
  windowMs: parsePositiveInt(
    process.env.RATE_LIMIT_TELEMETRY_WINDOW_MS,
    60 * 1000
  ),
  limit: parsePositiveInt(
    process.env.RATE_LIMIT_TELEMETRY_MAX,
    isProduction ? 120 : 300
  ),
});

// General limiter for protected REST API routes (frontend polling & CRUD)
export const apiLimiter = createRateLimiter({
  namespace: "api",
  windowMs: parsePositiveInt(
    process.env.RATE_LIMIT_API_WINDOW_MS,
    15 * 60 * 1000
  ),
  limit: parsePositiveInt(
    process.env.RATE_LIMIT_API_MAX,
    isProduction ? 200 : 500
  ),
});

// Dedicated limiter for device API key generation and rotation
export const deviceKeyLimiter = createRateLimiter({
  namespace: "device-key",
  windowMs: parsePositiveInt(
    process.env.RATE_LIMIT_DEVICE_KEY_WINDOW_MS,
    15 * 60 * 1000
  ),
  limit: parsePositiveInt(
    process.env.RATE_LIMIT_DEVICE_KEY_MAX,
    isProduction ? 15 : 30
  ),
});
