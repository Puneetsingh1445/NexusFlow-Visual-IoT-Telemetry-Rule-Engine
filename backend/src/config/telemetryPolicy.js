const readPositiveInteger = (value, fallback, name, { allowZero = false } = {}) => {
  if (value === undefined || String(value).trim() === "") return fallback;
  const raw = String(value).trim();
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be an integer`);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < (allowZero ? 0 : 1)) {
    throw new Error(`${name} must be ${allowZero ? "0 or a positive" : "a positive"} integer`);
  }
  return parsed;
};

export const getTelemetryRetentionDays = (env = process.env) => {
  const days = readPositiveInteger(env.TELEMETRY_RETENTION_DAYS, 0, "TELEMETRY_RETENTION_DAYS", {
    allowZero: true,
  });
  if (days > 36_500) throw new Error("TELEMETRY_RETENTION_DAYS must not exceed 36500 days");
  return days;
};

export const getTelemetryDeviceQuota = (env = process.env) => {
  const limit = readPositiveInteger(env.TELEMETRY_DEVICE_QUOTA_MAX, 120, "TELEMETRY_DEVICE_QUOTA_MAX");
  const windowMs = readPositiveInteger(
    env.TELEMETRY_DEVICE_QUOTA_WINDOW_MS,
    60_000,
    "TELEMETRY_DEVICE_QUOTA_WINDOW_MS"
  );
  if (windowMs > 2_592_000_000) throw new Error("TELEMETRY_DEVICE_QUOTA_WINDOW_MS must not exceed 30 days");
  return { limit, windowMs };
};
