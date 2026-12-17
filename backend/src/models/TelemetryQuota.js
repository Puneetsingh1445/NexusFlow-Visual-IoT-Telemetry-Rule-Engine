import mongoose from "mongoose";

const telemetryQuotaSchema = new mongoose.Schema(
  {
    // Deterministic per-device, per-window key prevents duplicate buckets.
    _id: { type: String },
    deviceId: { type: String, required: true },
    windowStart: { type: Date, required: true },
    count: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);

telemetryQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const TelemetryQuota = mongoose.model("TelemetryQuota", telemetryQuotaSchema);
export default TelemetryQuota;
