import express from "express";
import { chatController } from "../controllers/chatController.js";
import { authMiddleware, optionalAuth } from "../middleware/auth.js";
import {
  validateChatMessage,
  validateThreadIdParam,
} from "../middleware/validator.js";
import { guestChatLimiter, chatLimiter } from "../middleware/rateLimit.js";

const router = express.Router();

// ✅ All thread routes require login
router.get("/threads", authMiddleware, chatController.getThreads);
router.get("/thread/:threadId", authMiddleware, validateThreadIdParam, chatController.getThread);
router.get("/threads/:threadId", authMiddleware, validateThreadIdParam, chatController.getThread); // REST plural alias
router.post("/thread", authMiddleware, chatController.createThread);
router.patch("/thread/:threadId", authMiddleware, validateThreadIdParam, chatController.updateThread);
router.delete("/thread/:threadId", authMiddleware, validateThreadIdParam, chatController.deleteThread);
router.delete("/thread/:threadId/messages", authMiddleware, validateThreadIdParam, chatController.clearMessages);

// ✅ Chat message routes allow both guest (server-limited) and authenticated users
router.post(
  "/chat",
  optionalAuth,
  guestChatLimiter,
  chatLimiter,
  validateChatMessage,
  chatController.sendMessage
);
router.post(
  "/message",
  optionalAuth,
  guestChatLimiter,
  chatLimiter,
  validateChatMessage,
  chatController.sendMessage
); // REST canonical alias
router.post(
  "/stream",
  optionalAuth,
  guestChatLimiter,
  chatLimiter,
  validateChatMessage,
  chatController.streamMessage
); // Real-time SSE token streaming endpoint

// 🆕 Model management routes
router.get("/models", optionalAuth, chatController.getAvailableModels);
router.patch("/preferences/model", authMiddleware, chatController.updateModelPreference);

export default router;
