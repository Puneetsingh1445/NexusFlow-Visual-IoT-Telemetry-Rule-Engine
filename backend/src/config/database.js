
import dns from "node:dns";
import mongoose from "mongoose";
import "dotenv/config";

// Configure DNS before connecting to MongoDB
dns.setServers(["8.8.8.8", "1.1.1.1"]);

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
      serverSelectionTimeoutMS: 15000,
    });

    console.log("MongoDB Connected Successfully!");
    console.log("Database:", mongoose.connection.name);

  } catch (error) {
    console.error("MongoDB Connection Failed:", error.message);
    process.exit(1);
  }
};

export default connectDB;
