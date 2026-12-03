/**
 * cors.js — Shared CORS origin validation for Express and Socket.IO.
 *
 * - Reads allowed origins from CORS_ORIGINS (comma-separated) or FRONTEND_URL.
 * - Includes standard local development origins when NODE_ENV !== "production".
 * - Avoids unrestricted `origin: "*"` in production.
 */

const DEV_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

/**
 * Build the list of allowed CORS origins from environment configuration.
 * @returns {string[]} Normalized origin strings without trailing slashes.
 */
export const getAllowedOrigins = () => {
  const configured = [
    ...(process.env.CORS_ORIGINS || "").split(","),
    process.env.FRONTEND_URL || "",
  ]
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  if (process.env.NODE_ENV !== "production") {
    return Array.from(new Set([...DEV_ORIGINS, ...configured]));
  }

  return Array.from(new Set(configured));
};

/**
 * Origin validator callback compatible with both `cors` and Socket.IO.
 * Allows requests without an Origin header (e.g. Postman, curl, Node clients)
 * and checks browser origins against the configured allowlist.
 */
export const corsOriginValidator = (origin, callback) => {
  if (!origin) {
    return callback(null, true);
  }

  const normalizedOrigin = origin.trim().replace(/\/+$/, "");
  const allowedOrigins = getAllowedOrigins();

  if (allowedOrigins.includes(normalizedOrigin)) {
    return callback(null, true);
  }

  return callback(null, false);
};

export const expressCorsOptions = {
  origin: corsOriginValidator,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  credentials: true,
};

export const socketCorsOptions = {
  origin: corsOriginValidator,
  methods: ["GET", "POST"],
  credentials: true,
};
