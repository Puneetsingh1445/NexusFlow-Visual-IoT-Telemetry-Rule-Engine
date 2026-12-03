/**
 * env.js — Startup environment variable validation for NexusFlow.
 *
 * Validates required configuration before database connection or HTTP binding.
 * Never logs or includes secret values, passwords, tokens, or full DB URIs
 * in thrown error messages.
 */

const ALLOWED_NODE_ENVS = new Set(["development", "production", "test"]);
const MIN_JWT_SECRET_LENGTH = 32;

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
  } else if (jwtSecret.trim().length < MIN_JWT_SECRET_LENGTH) {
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
  };
};
