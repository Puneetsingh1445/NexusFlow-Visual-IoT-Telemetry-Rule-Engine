
import mongoose from "mongoose";

const telemetrySchema = new mongoose.Schema(
  {
    // userId links this telemetry reading to the user who owns the source device
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    deviceId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
      index: true,
    },

    temperature: {
      type: Number,
      min: -100,
      max: 200,
      validate: {
        validator: (v) => v === undefined || Number.isFinite(v),
        message: "Temperature must be a finite number",
      },
    },

    humidity: {
      type: Number,
      min: 0,
      max: 100,
      validate: {
        validator: (v) => v === undefined || Number.isFinite(v),
        message: "Humidity must be a finite number",
      },
    },

    pressure: {
      type: Number,
      min: 0,
      validate: {
        validator: (v) => v === undefined || Number.isFinite(v),
        message: "Pressure must be a finite number",
      },
    },

    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },

    // Set only for new telemetry when TELEMETRY_RETENTION_DAYS is enabled.
    // Legacy documents have no expiresAt and are outside the TTL index filter.
    expiresAt: {
      type: Date,
      default: undefined,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

// Compound index: fast queries for a user's device telemetry in time order
telemetrySchema.index({ userId: 1, deviceId: 1, timestamp: -1 });

// TTL cleanup is asynchronous. The partial filter ensures documents without
// an explicit expiresAt (including all pre-policy records) are never expired.
telemetrySchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: 0,
    partialFilterExpression: { expiresAt: { $type: "date" } },
  }
);

const Telemetry = mongoose.model("Telemetry", telemetrySchema);

export default Telemetry;
