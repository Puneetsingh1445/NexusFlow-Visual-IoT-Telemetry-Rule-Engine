/**
 * env.js — Startup environment variable validation for NexusFlow.
 *
 * Validates required configuration before database connection or HTTP binding.
 * Never logs or includes secret values, passwords, tokens, or full DB URIs
 * in thrown error messages.
 */

const ALLOWED_NODE_ENVS = new Set(["development", "production", "test"]);
const MIN_JWT_SECRET_LENGTH = 32;
const MIN_JWT_SECRET_BYTES = 32;
const JWT_SECRET_PLACEHOLDER_PATTERN =
  /(?:placeholder|change[-_ ]?me|replace[-_ ]?with|your[-_ ]?(?:secret|key)|example[-_ ]?secret|default[-_ ]?secret)/i;
const JWT_SECRET_REPEATED_PATTERN = /^(.)\1+$/;

const isValidProductionJwtSecret = (secret) => {
  if (
    typeof secret !== "string" ||
    secret.length === 0 ||
    secret !== secret.trim() ||
    JWT_SECRET_PLACEHOLDER_PATTERN.test(secret) ||
    JWT_SECRET_REPEATED_PATTERN.test(secret) ||
    !/^[A-Za-z0-9_-]+$/.test(secret)
  ) {
    return false;
  }

  const decoded = Buffer.from(secret, "base64url");
  return (
    decoded.length >= MIN_JWT_SECRET_BYTES &&
    decoded.toString("base64url") === secret
  );
};

export const parseTrustProxySetting = (value) => {
  if (value === undefined) return false;
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "false" || normalized === "0") return false;
  if (!/^\d+$/.test(normalized)) return null;
  const hops = Number(normalized);
  return Number.isSafeInteger(hops) && hops > 0 ? hops : null;
};

const validateOrigin = (rawOrigin, varName, errors) => {
  if (rawOrigin === "*") {
    errors.push(`${varName} must not contain wildcard "*"`);
    return null;
  }

  let parsed;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    errors.push(`${varName} contains an invalid URL`);
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    errors.push(`${varName} origins must use http:// or https://`);
    return null;
  }

  if (parsed.username || parsed.password) {
    errors.push(`${varName} origins must not contain credentials`);
    return null;
  }

  return parsed.origin;
};

const validateMongoUri = (rawUri, errors) => {
  if (!/^mongodb(\+srv)?:\/\/\S+$/i.test(rawUri)) {
    errors.push("MONGODB_URI must be a valid mongodb:// or mongodb+srv:// URI");
    return false;
  }

  try {
    const parsed = new URL(rawUri);
    if (!parsed.hostname) {
      errors.push("MONGODB_URI must include a valid database host");
      return false;
    }
  } catch {
    errors.push("MONGODB_URI must be a valid mongodb:// or mongodb+srv:// URI");
    return false;
  }

  return true;
};

/**
 * Validate environment variables and return normalized non-secret config.
 * @param {NodeJS.ProcessEnv} [env=process.env]
 */
export const validateEnv = (env = process.env) => {
  const errors = [];

  // 1. NODE_ENV
  const nodeEnv = (env.NODE_ENV || "development").trim();
  if (!ALLOWED_NODE_ENVS.has(nodeEnv)) {
    errors.push(
      `NODE_ENV must be one of: ${Array.from(ALLOWED_NODE_ENVS).join(", ")}`
    );
  }

  const trustProxy = parseTrustProxySetting(env.TRUST_PROXY);
  if (nodeEnv === "production" && env.TRUST_PROXY === undefined) {
    errors.push("TRUST_PROXY must be explicitly configured in production");
  } else if (env.TRUST_PROXY !== undefined && trustProxy === null) {
    errors.push("TRUST_PROXY must be false, 0, or an explicit positive integer hop count");
  }

  if (nodeEnv === "production") {
    const redisUrl = typeof env.REDIS_URL === "string" ? env.REDIS_URL.trim() : "";
    if (!redisUrl) {
      errors.push("REDIS_URL is required in production");
    } else {
      try {
        const parsedRedisUrl = new URL(redisUrl);
        if (!["redis:", "rediss:"].includes(parsedRedisUrl.protocol) || !parsedRedisUrl.hostname) {
          errors.push("REDIS_URL must use redis:// or rediss:// and include a host");
        }
      } catch {
        errors.push("REDIS_URL must use redis:// or rediss:// and include a host");
      }
    }
  }

  for (const variable of ["SOCKET_RATE_LIMIT_MAX", "SOCKET_RATE_LIMIT_WINDOW_MS"]) {
    const value = env[variable];
    if (value !== undefined && (!/^\d+$/.test(String(value).trim()) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)) {
      errors.push(`${variable} must be a positive integer`);
    }
  }

  // Retention is opt-in: unset or 0 keeps telemetry indefinitely.
  const retentionRaw = env.TELEMETRY_RETENTION_DAYS;
  let telemetryRetentionDays = 0;
  if (retentionRaw !== undefined && String(retentionRaw).trim() !== "") {
    const raw = String(retentionRaw).trim();
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > 36_500) {
      errors.push("TELEMETRY_RETENTION_DAYS must be 0 through 36500 days");
    } else {
      telemetryRetentionDays = Number(raw);
    }
  }

  const telemetryDeviceQuotaMax = parsePositiveSetting(
    env.TELEMETRY_DEVICE_QUOTA_MAX,
    120,
    "TELEMETRY_DEVICE_QUOTA_MAX",
    errors
  );
  const telemetryDeviceQuotaWindowMs = parsePositiveSetting(
    env.TELEMETRY_DEVICE_QUOTA_WINDOW_MS,
    60_000,
    "TELEMETRY_DEVICE_QUOTA_WINDOW_MS",
    errors
  );
  if (telemetryDeviceQuotaWindowMs > 2_592_000_000) {
    errors.push("TELEMETRY_DEVICE_QUOTA_WINDOW_MS must not exceed 30 days");
  }

  // 2. PORT
  const rawPort = env.PORT !== undefined ? String(env.PORT).trim() : "";
  let port = 5000;
  if (rawPort !== "") {
    if (!/^\d+$/.test(rawPort)) {
      errors.push("PORT must be an integer between 1 and 65535");
    } else {
      const parsedPort = Number.parseInt(rawPort, 10);
      if (parsedPort < 1 || parsedPort > 65535) {
        errors.push("PORT must be an integer between 1 and 65535");
      } else {
        port = parsedPort;
      }
    }
  }

  // 3. JWT_SECRET
  const jwtSecret = typeof env.JWT_SECRET === "string" ? env.JWT_SECRET : "";
  if (jwtSecret.trim().length === 0) {
    errors.push("JWT_SECRET is required");
  } else if (
    nodeEnv === "production" &&
    !isValidProductionJwtSecret(jwtSecret)
  ) {
    errors.push(
      "JWT_SECRET must be canonical base64url encoding of at least 32 bytes"
    );
  } else if (
    nodeEnv !== "production" &&
    jwtSecret.trim().length < MIN_JWT_SECRET_LENGTH
  ) {
    errors.push(
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long`
    );
  }

  // 4. MongoDB configuration (supports MONGODB_URI or existing Atlas fields)
  const mongoUri =
    typeof env.MONGODB_URI === "string" ? env.MONGODB_URI.trim() : "";
  const mongoUser =
    typeof env.MONGODB_USER === "string" ? env.MONGODB_USER.trim() : "";
  const mongoPassword =
    typeof env.MONGODB_PASSWORD === "string" ? env.MONGODB_PASSWORD : "";
  const mongoHost =
    typeof env.MONGODB_HOST === "string" ? env.MONGODB_HOST.trim() : "";

  if (mongoUri !== "") {
    validateMongoUri(mongoUri, errors);
  } else {
    const hasAnyAtlasPart = Boolean(mongoUser || mongoPassword || mongoHost);
    if (!hasAnyAtlasPart) {
      errors.push(
        "MongoDB configuration is missing: set MONGODB_URI or MONGODB_USER, MONGODB_PASSWORD, and MONGODB_HOST"
      );
    } else {
      if (!mongoUser) errors.push("MONGODB_USER is required when MONGODB_URI is not set");
      if (!mongoPassword.trim()) {
        errors.push("MONGODB_PASSWORD is required when MONGODB_URI is not set");
      }
      if (!mongoHost) {
        errors.push("MONGODB_HOST is required when MONGODB_URI is not set");
      } else if (/[@/?#\s:]/.test(mongoHost)) {
        errors.push("MONGODB_HOST must be a valid hostname without protocol or credentials");
      }
    }
  }

  // 5. Frontend / CORS origins
  const configuredOrigins = [];

  if (typeof env.FRONTEND_URL === "string" && env.FRONTEND_URL.trim() !== "") {
    const valid = validateOrigin(env.FRONTEND_URL.trim(), "FRONTEND_URL", errors);
    if (valid) configuredOrigins.push(valid);
  }

  if (typeof env.CORS_ORIGINS === "string" && env.CORS_ORIGINS.trim() !== "") {
    const entries = env.CORS_ORIGINS.split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    for (const entry of entries) {
      const valid = validateOrigin(entry, "CORS_ORIGINS", errors);
      if (valid) configuredOrigins.push(valid);
    }
  }

  if (nodeEnv === "production" && configuredOrigins.length === 0) {
    errors.push(
      "FRONTEND_URL or CORS_ORIGINS must be configured with at least one valid origin in production"
    );
  }

  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration:\n- ${errors.join("\n- ")}`);
  }

  return {
    nodeEnv,
    port,
    corsOrigins: Array.from(new Set(configuredOrigins)),
    telemetryRetentionDays,
    telemetryDeviceQuotaMax,
    telemetryDeviceQuotaWindowMs,
    trustProxy,
  };
};

function parsePositiveSetting(value, fallback, name, errors) {
  if (value === undefined || String(value).trim() === "") return fallback;
  const raw = String(value).trim();
  if (!/^\d+$/.test(raw)) {
    errors.push(`${name} must be a positive integer`);
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    errors.push(`${name} must be a positive integer`);
    return fallback;
  }
  return parsed;
}
