
import mongoose from "mongoose";

const connectDB = async () => {
  try {
    const directUri = process.env.MONGODB_URI?.trim();
    let uri;

    if (directUri) {
      uri = directUri;
    } else {
      const username = process.env.MONGODB_USER;
      const password = process.env.MONGODB_PASSWORD;
      const host = process.env.MONGODB_HOST;

      if (!username || !password || !host) {
        throw new Error("MongoDB configuration is missing");
      }

      const encodedUser = encodeURIComponent(username);
      const encodedPassword = encodeURIComponent(password);

      uri = `mongodb+srv://${encodedUser}:${encodedPassword}@${host}/nexusflow_db?retryWrites=true&w=majority`;
    }

    console.log("Connecting to MongoDB...");

    await mongoose.connect(uri, {
      // Use the host's configured resolver for Atlas SRV records. Hardcoding
      // public DNS here can hang when outbound DNS is restricted by hosting.
      serverSelectionTimeoutMS: 10_000,
      connectTimeoutMS: 10_000,
    });

    console.log("MongoDB Connected Successfully!");
    console.log("Database:", mongoose.connection.name);

  } catch (error) {
    // Do not echo the URI or driver topology details; they can contain host
    // identifiers. The error class/code is enough to distinguish timeout/auth.
    const details = [error?.name, error?.code].filter(Boolean).join(" ");
    console.error("MongoDB Connection Failed:", details || "Unknown connection error");
    throw new Error(`MongoDB connection failed${error?.name ? ` (${error.name})` : ""}`, {
      cause: error,
    });
  }
};

export default connectDB;
