
import dns from "node:dns";

// Configure DNS for MongoDB Atlas
dns.setServers(["8.8.8.8", "8.8.4.4"]);

// Load environment variables
import "dotenv/config";

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import proxyaddr from "proxy-addr";

import app from "./app.js";
import connectDB from "./config/database.js";
import { socketCorsOptions } from "./config/cors.js";
import { validateEnv } from "./config/env.js";
import { connectRateLimitRedis } from "./config/sharedRateLimitStore.js";
import { createSocketConnectionLimiter } from "./middleware/socketConnectionLimiter.js";

// Create HTTP server using Express
const httpServer = http.createServer(app);

// Initialize Socket.IO with restricted CORS
const io = new Server(httpServer, {
  cors: socketCorsOptions,
});

// Make Socket.IO available to other backend files
app.set("io", io);

// Count initial Socket.IO connection attempts using the same explicitly
// configured proxy trust rules as Express. Reconnects are counted as attempts.
io.use(createSocketConnectionLimiter({
  getIp: (socket) => proxyaddr(socket.request, app.get("trust proxy fn")),
}));

// Authenticate every Socket.IO connection using the same JWT secret and payload
io.use((socket, next) => {
  try {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      console.error("Socket.IO authentication error: JWT_SECRET is not configured");
      return next(new Error("Authentication error: Server configuration error"));
    }

    const token = socket.handshake.auth?.token;

    if (!token || typeof token !== "string" || token.trim() === "") {
      return next(new Error("Authentication error: Token is required"));
    }

    const decoded = jwt.verify(token, jwtSecret);

    if (
      !decoded ||
      typeof decoded !== "object" ||
      typeof decoded.userId !== "string" ||
      decoded.userId.trim() === ""
    ) {
      return next(new Error("Authentication error: Invalid token payload"));
    }

    socket.user = {
      userId: decoded.userId,
      role: decoded.role,
    };

    return next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return next(new Error("Authentication error: Token expired"));
    }
    return next(new Error("Authentication error: Invalid token"));
  }
});

// Socket.IO connection handling — bind each socket strictly to its own user room
io.on("connection", (socket) => {
  const userRoom = `user:${socket.user.userId}`;
  socket.join(userRoom);

  console.log("Client connected:", socket.id);

  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
  });
});

// Start server
const startServer = async () => {
  try {
    // Validate required environment configuration before connecting or listening
    const config = validateEnv(process.env);

    // Production uses one Redis connection for all distributed limit stores.
    if (config.nodeEnv === "production") await connectRateLimitRedis();

    // Connect to MongoDB
    await connectDB();

    // Start HTTP and Socket.IO server
    httpServer.listen(config.port, () => {
      console.log(`NexusFlow server running on port ${config.port}`);
      console.log("Socket.IO is ready!");
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
};

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startServer();
}

export { app, httpServer, io, startServer };
