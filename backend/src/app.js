
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";

// Import routes
import deviceRoutes from "./routes/deviceRoutes.js";
import telemetryRoutes from "./routes/telemetryRoutes.js";
import workflowRoutes from "./routes/workflowRoutes.js";
import alertRoutes from "./routes/alertRoutes.js";
import authRoutes from "./routes/authRoutes.js";

// Import authentication middleware
import authMiddleware from "./middleware/authMiddleware.js";
import { apiLimiter } from "./middleware/rateLimiter.js";

// Import centralized error handler (Task 3)
import errorHandler from "./middleware/errorHandler.js";
import { expressCorsOptions } from "./config/cors.js";

const app = express();

// Trust the first proxy hop in production (or when configured) so rate limiting uses the real client IP
const trustProxyHops =
  process.env.TRUST_PROXY !== undefined
    ? process.env.TRUST_PROXY === "false" || process.env.TRUST_PROXY === "0"
      ? false
      : Number(process.env.TRUST_PROXY) || 1
    : process.env.NODE_ENV === "production"
      ? 1
      : false;
app.set("trust proxy", trustProxyHops);

// ================================
// MIDDLEWARE
// ================================

app.use(helmet());
app.use(cors(expressCorsOptions));
app.use(express.json({ limit: "16kb" }));
app.use(morgan("dev"));

// ================================
// HOME ROUTE
// ================================

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Welcome to NexusFlow Backend",
  });
});

// ================================
// HEALTH CHECK ROUTE  (public — no auth required)
// ================================

app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "NexusFlow server is running",
    status: "healthy",
  });
});

// ================================
// AUTHENTICATION ROUTES  (public — no auth required)
// POST /api/auth/register  → register a new user
// POST /api/auth/login     → login and receive a JWT
// ================================

app.use("/api/auth", authRoutes);

// Protected route - Get logged-in user info
app.get("/api/auth/me", apiLimiter, authMiddleware, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Authentication successful!",
    user: req.user,
  });
});

// ================================
// DEVICE ROUTES  (protected — valid JWT required)
// ================================

app.use("/api/devices", apiLimiter, authMiddleware, deviceRoutes);

// ================================
// TELEMETRY ROUTES
// POST /api/telemetry           → authenticated via Device API Key (deviceAuthMiddleware)
// GET  /api/telemetry/:deviceId → authenticated via User JWT (authMiddleware)
// ================================

app.use("/api/telemetry", telemetryRoutes);

// ================================
// WORKFLOW ROUTES  (protected — valid JWT required)
// ================================

app.use("/api/workflows", apiLimiter, authMiddleware, workflowRoutes);

// ================================
// ALERT ROUTES  (protected — valid JWT required)
// ================================

app.use("/api/alerts", apiLimiter, authMiddleware, alertRoutes);

// ================================
// 404 - ROUTE NOT FOUND
// ================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
   message: "The requested API endpoint could not be found.",
  });
});

// ================================
// CENTRALIZED ERROR HANDLER  ← MUST be last, after all routes and 404
// Express identifies this as an error handler because it has 4 parameters.
// All controllers call next(error) to reach this handler.
// ================================

app.use(errorHandler);

export default app;
