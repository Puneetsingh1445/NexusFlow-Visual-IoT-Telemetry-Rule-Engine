
import mongoose from "mongoose";

const deviceSchema = new mongoose.Schema(
  {
    // userId links this device to its owner (the authenticated user who created it)
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    deviceId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 64,
    },

    deviceType: {
      type: String,
      required: true,
      enum: ["temperature", "humidity", "pressure", "other"],
    },

    location: {
      type: String,
      trim: true,
      maxlength: 200,
      default: "Unknown",
    },

    status: {
      type: String,
      enum: ["online", "offline"],
      default: "offline",
    },

    lastSeen: {
      type: Date,
      default: null,
    },

    // SHA-256 hash of the device API key (never returned in queries or JSON)
    apiKeyHash: {
      type: String,
      select: false,
    },

    // Safe non-secret prefix (e.g. "nf_dev_a1b2c3d4") for identifying an active key in UI
    apiKeyPrefix: {
      type: String,
      default: null,
    },

    apiKeyCreatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret) => {
        delete ret.apiKeyHash;
        return ret;
      },
    },
    toObject: {
      transform: (_doc, ret) => {
        delete ret.apiKeyHash;
        return ret;
      },
    },
  }
);

// Ensure non-null apiKeyHash values are globally unique while allowing devices without a key
deviceSchema.index(
  { apiKeyHash: 1 },
  {
    unique: true,
    partialFilterExpression: { apiKeyHash: { $type: "string" } },
  }
);

const Device = mongoose.model("Device", deviceSchema);

export default Device;
