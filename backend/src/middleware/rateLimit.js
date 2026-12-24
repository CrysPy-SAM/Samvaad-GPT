import rateLimit from "express-rate-limit";
import { ENV } from "../config/env.js";

export const createRateLimiter = (windowMs, max, message, skip = undefined) => {
  return rateLimit({
    windowMs,
    max,
    message: { success: false, error: message },
    standardHeaders: true,
    legacyHeaders: false,
    ...(skip ? { skip } : {}),
  });
};

export const apiLimiter = createRateLimiter(
  ENV.RATE_LIMIT_WINDOW,
  ENV.RATE_LIMIT_MAX,
  "Too many requests from this IP, please try again later."
);

export const authLimiter = createRateLimiter(
  15 * 60 * 1000, // 15 minutes
  ENV.NODE_ENV === "development" ? 30 : 10,
  "Too many authentication attempts, please try again later."
);

export const otpLimiter = createRateLimiter(
  15 * 60 * 1000, // 15 minutes
  ENV.NODE_ENV === "development" ? 15 : 5,
  "Too many OTP requests. Please wait before trying again."
);

export const fileLimiter = createRateLimiter(
  60 * 60 * 1000, // 1 hour
  10, // 10 files
  "Too many file uploads, please try again later."
);

// Server-side enforcement for unauthenticated guest chat (prevents API credit draining)
export const guestChatLimiter = createRateLimiter(
  ENV.GUEST_CHAT_LIMIT_WINDOW,
  ENV.GUEST_CHAT_LIMIT_MAX,
  "Guest message limit reached. Please log in to continue chatting.",
  (req) => Boolean(req.user?.id) // authenticated users bypass guest cap
);

// Per-user/IP chat rate limit for authenticated requests
export const chatLimiter = createRateLimiter(
  15 * 60 * 1000, // 15 minutes
  60,
  "Too many chat messages sent. Please slow down."
);
