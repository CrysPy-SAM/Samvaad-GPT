import User from "../models/User.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { ENV } from "../config/env.js";
import { ApiError } from "../utils/response.js";
import { twilioService, formatPhone } from "../services/twilioService.js";
import { logger } from "../utils/logger.js";

// Precomputed dummy bcrypt hash to equalize login timing when user does not exist
const DUMMY_PASSWORD_HASH =
  "$2b$10$CwTycUXWue0Thq9StjUM0uJ8uW7M/kB8gF2s5t4r7j1wX0e9c2a1q";

const signAuthToken = (user, extraClaims = {}) => {
  return jwt.sign(
    {
      id: user._id,
      tv: user.tokenVersion || 0,
      ...extraClaims,
    },
    ENV.JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: ENV.JWT_EXPIRES_IN,
    }
  );
};

export const authController = {
  // Register with Email/Password
  register: async (req, res, next) => {
    try {
      const { name, email, password } = req.body;
      const normalizedEmail = String(email).trim().toLowerCase();
      const trimmedName = String(name).trim();

      const existing = await User.findOne({ email: normalizedEmail });
      if (existing) {
        throw new ApiError(409, "An account with this email already exists");
      }

      const user = new User({
        name: trimmedName,
        email: normalizedEmail,
        password,
      });
      await user.save();

      const token = signAuthToken(user, { email: user.email });

      logger.success(`User registered: ${user._id}`);

      res.status(201).json({
        success: true,
        message: "Account created successfully",
        token,
        user: { id: user._id, name: user.name, email: user.email },
      });
    } catch (err) {
      next(err);
    }
  },

  // Login with Email/Password
  login: async (req, res, next) => {
    try {
      const { email, password } = req.body;

      if (
        typeof email !== "string" ||
        typeof password !== "string" ||
        !email.trim() ||
        !password
      ) {
        throw new ApiError(400, "Email and password are required");
      }

      const normalizedEmail = email.trim().toLowerCase();

      const user = await User.findOne({ email: normalizedEmail });
      if (!user || !user.password) {
        // Equalize timing to hinder account enumeration
        await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
        throw new ApiError(401, "Invalid email or password");
      }

      const isMatch = await user.comparePassword(password);
      if (!isMatch) {
        throw new ApiError(401, "Invalid email or password");
      }

      const token = signAuthToken(user, { email: user.email });

      logger.success(`User logged in: ${user._id}`);

      res.json({
        success: true,
        message: "Login successful",
        token,
        user: { id: user._id, name: user.name, email: user.email },
      });
    } catch (err) {
      next(err);
    }
  },

  // Send OTP (Phone Auth)
  sendOTP: async (req, res, next) => {
    try {
      const { phone, name } = req.body;

      if (typeof phone !== "string" || !phone.trim()) {
        throw new ApiError(400, "Phone number required");
      }

      const cleanedDigits = phone.replace(/\D/g, "");
      if (cleanedDigits.length < 10 || cleanedDigits.length > 15) {
        throw new ApiError(
          400,
          "Please enter a valid phone number (10 to 15 digits)"
        );
      }

      const normalizedPhone = formatPhone(phone);
      await twilioService.sendOTP(normalizedPhone);

      const safeName = typeof name === "string" ? name.trim() : "";
      logger.info(
        `OTP sent to phone ending in ${normalizedPhone.slice(-4)}${
          safeName ? " (name provided)" : ""
        }`
      );

      res.json({
        success: true,
        message: "OTP sent successfully",
      });
    } catch (err) {
      next(err);
    }
  },

  // Verify OTP (Phone Auth)
  verifyOTP: async (req, res, next) => {
    try {
      const { phone, otp, name } = req.body;

      if (typeof phone !== "string" || !phone.trim() || otp === undefined || otp === null) {
        throw new ApiError(400, "Phone and OTP required");
      }

      const cleanOtp = String(otp).trim();
      if (!/^\d{6}$/.test(cleanOtp)) {
        throw new ApiError(400, "A valid 6-digit OTP is required");
      }

      const normalizedPhone = formatPhone(phone);
      const safeName = typeof name === "string" ? name.trim().slice(0, 50) : "";

      // ✅ Verify OTP via Twilio using normalized phone and trimmed 6-digit OTP
      const isVerified = await twilioService.verifyOTP(normalizedPhone, cleanOtp);
      if (!isVerified) {
        throw new ApiError(400, "Invalid or expired OTP");
      }

      // ✅ Find user by canonical E.164 phone number (prevents duplicate accounts)
      let user = await User.findOne({ phone: normalizedPhone });

      if (!user) {
        // Do NOT generate fake email or weak Math.random() password
        user = new User({
          name: safeName.length >= 2 ? safeName : `User-${normalizedPhone.slice(-4)}`,
          phone: normalizedPhone,
          phoneVerified: true,
        });
        await user.save();
        logger.success(`New user created via phone ending in ${normalizedPhone.slice(-4)}`);
      } else {
        let updated = false;
        if (!user.phoneVerified) {
          user.phoneVerified = true;
          updated = true;
        }
        if (safeName.length >= 2 && (!user.name || user.name.startsWith("User-"))) {
          user.name = safeName;
          updated = true;
        }
        if (updated) {
          await user.save();
        }
      }

      const token = signAuthToken(user, {
        phone: user.phone,
        ...(user.email ? { email: user.email } : {}),
      });

      res.json({
        success: true,
        message: "OTP verified successfully",
        token,
        user: {
          id: user._id,
          name: user.name,
          phone: user.phone,
          ...(user.email ? { email: user.email } : {}),
        },
      });
    } catch (err) {
      next(err);
    }
  },

  // Logout - Atomically revoke all prior user tokens / sessions
  logout: async (req, res, next) => {
    try {
      const userId = req.user?.id || req.user?._id;
      if (userId) {
        await User.findByIdAndUpdate(userId, {
          $inc: { tokenVersion: 1 },
          $set: { tokenInvalidatedBefore: new Date() },
        });
        logger.info(`User logged out and session revoked: ${userId}`);
      }
      res.status(200).json({
        success: true,
        message: "Logged out successfully",
      });
    } catch (err) {
      next(err);
    }
  },
};
