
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
  },
  {
    timestamps: true,
  }
);

const Device = mongoose.model("Device", deviceSchema);

export default Device;
