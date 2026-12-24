import express from "express";
import { authController } from "../controllers/authController.js";
import {
  validateRegistration,
  validateLogin,
  validateSendOTP,
  validateVerifyOTP,
} from "../middleware/validator.js";
import { authLimiter, otpLimiter } from "../middleware/rateLimit.js";
import { optionalAuth } from "../middleware/auth.js";

const router = express.Router();

router.use(authLimiter);

// Email/Password Auth
router.post("/register", validateRegistration, authController.register);
router.post("/login", validateLogin, authController.login);

// Phone/OTP Auth (extra strict OTP rate limit to prevent SMS pumping / brute-force)
router.post("/send-otp", otpLimiter, validateSendOTP, authController.sendOTP);
router.post("/verify-otp", otpLimiter, validateVerifyOTP, authController.verifyOTP);

// Logout / Session Invalidation
router.post("/logout", optionalAuth, authController.logout);

export default router;
