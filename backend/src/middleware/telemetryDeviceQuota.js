import TelemetryQuota from "../models/TelemetryQuota.js";
import { getTelemetryDeviceQuota } from "../config/telemetryPolicy.js";

const consumeDeviceQuota = async ({ device, now = Date.now(), quotaModel = TelemetryQuota }) => {
  if (!device?._id || !device.deviceId) {
    throw new Error("Authenticated device context is unavailable");
  }

  const { limit, windowMs } = getTelemetryDeviceQuota();
  const windowStartMs = Math.floor(now / windowMs) * windowMs;
  const windowStart = new Date(windowStartMs);
  const bucketId = `${String(device._id)}:${windowStartMs}`;
  const update = {
    $inc: { count: 1 },
    $setOnInsert: {
      deviceId: device.deviceId,
      windowStart,
      // Keep expired counters briefly to avoid an edge overlap during cleanup.
      expiresAt: new Date(windowStartMs + windowMs + 60_000),
    },
  };

  let bucket;
  try {
    bucket = await quotaModel.findOneAndUpdate(
      { _id: bucketId },
      update,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    // Parallel first requests can both attempt the initial upsert. The unique
    // _id makes one win; retrying the increment applies the other request once.
    if (error?.code !== 11000) throw error;
    bucket = await quotaModel.findOneAndUpdate(
      { _id: bucketId },
      { $inc: { count: 1 } },
      { new: true, upsert: false }
    );
  }

  if (!bucket || !Number.isSafeInteger(bucket.count)) {
    throw new Error("Telemetry quota counter could not be read");
  }

  return {
    allowed: bucket.count <= limit,
    limit,
    retryAfterSeconds: Math.max(1, Math.ceil((windowStartMs + windowMs - now) / 1000)),
  };
};

const telemetryDeviceQuota = async (req, res, next) => {
  try {
    const result = await consumeDeviceQuota({ device: req.device });
    if (!result.allowed) {
      res.set("Retry-After", String(result.retryAfterSeconds));
      res.set("RateLimit-Limit", String(result.limit));
      return res.status(429).json({
        success: false,
        message: "Device telemetry quota exceeded. Please retry after the quota window resets.",
      });
    }
    return next();
  } catch {
    // Fail closed: storage failure must never silently disable quota checks.
    return res.status(503).json({
      success: false,
      message: "Telemetry ingestion is temporarily unavailable. Please retry shortly.",
    });
  }
};

export { consumeDeviceQuota };
export default telemetryDeviceQuota;
