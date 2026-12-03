
import express from "express";
import { registerUser, loginUser } from "../controllers/authController.js";
import { validate } from "../middleware/validate.js";
import { authLimiter } from "../middleware/rateLimiter.js";
import { registerSchema, loginSchema } from "../validators/auth.validators.js";

const router = express.Router();

// POST /api/auth/register
// authLimiter runs FIRST → validate(registerSchema) → registerUser
router.post("/register", authLimiter, validate(registerSchema), registerUser);

// POST /api/auth/login
router.post("/login", authLimiter, validate(loginSchema), loginUser);

export default router;
