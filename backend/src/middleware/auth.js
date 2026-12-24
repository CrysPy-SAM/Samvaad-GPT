import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { ENV } from "../config/env.js";
import { ApiError } from "../utils/response.js";
import User from "../models/User.js";

const extractBearerToken = (authHeader) => {
  if (!authHeader || typeof authHeader !== "string") return null;
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
};

const isTokenRevoked = (decoded, user) => {
  // Primary check: atomic tokenVersion counter (zero clock-skew / same-second race bugs)
  if (typeof decoded.tv === "number") {
    return decoded.tv !== (user.tokenVersion || 0);
  }

  // Backward-compatibility check for legacy tokens without tv claim:
  // reject any token issued at or before tokenInvalidatedBefore (no grace window)
  if (user.tokenInvalidatedBefore && typeof decoded.iat === "number") {
    const issuedAtMs = decoded.iat * 1000;
    const revokedAtMs = new Date(user.tokenInvalidatedBefore).getTime();
    return issuedAtMs <= revokedAtMs;
  }

  // If user has ever logged out and token has no tv or iat, reject it
  if (user.tokenInvalidatedBefore && typeof decoded.iat !== "number") {
    return true;
  }

  return false;
};

// ✅ Full authentication required with session invalidation support
export const authMiddleware = async (req, res, next) => {
  try {
    const token = extractBearerToken(req.headers.authorization);

    if (!token) {
      return next(new ApiError(401, "No authentication token provided"));
    }

    let decoded;
    try {
      decoded = jwt.verify(token, ENV.JWT_SECRET, { algorithms: ["HS256"] });
    } catch {
      return next(new ApiError(401, "Invalid or expired token"));
    }

    const userId = decoded?.id || decoded?._id;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return next(new ApiError(401, "Malformed token payload"));
    }

    // Verify user exists and token has not been revoked by a logout action
    const user = await User.findById(userId).select(
      "email tokenInvalidatedBefore tokenVersion"
    );
    if (!user) {
      return next(new ApiError(401, "User session not found or user deleted"));
    }

    if (isTokenRevoked(decoded, user)) {
      return next(
        new ApiError(401, "Session has been terminated. Please log in again.")
      );
    }

    req.user = {
      id: user._id.toString(),
      email: user.email,
    };

    next();
  } catch {
    next(new ApiError(401, "Authentication failed"));
  }
};

// ✅ Optional authentication (for guest / hybrid routes)
export const optionalAuth = async (req, res, next) => {
  const token = extractBearerToken(req.headers.authorization);

  if (!token) {
    req.user = null;
    return next();
  }

  try {
    const decoded = jwt.verify(token, ENV.JWT_SECRET, { algorithms: ["HS256"] });
    const userId = decoded?.id || decoded?._id;

    if (userId && mongoose.Types.ObjectId.isValid(userId)) {
      const user = await User.findById(userId).select(
        "email tokenInvalidatedBefore tokenVersion"
      );
      if (user && !isTokenRevoked(decoded, user)) {
        req.user = {
          id: user._id.toString(),
          email: user.email,
        };
      } else {
        req.user = null;
      }
    } else {
      req.user = null;
    }
  } catch {
    req.user = null; // invalid → safely continue as guest
  }

  next();
};
