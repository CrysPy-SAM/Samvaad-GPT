import mongoose from "mongoose";
import Thread from "../models/Thread.js";
import User from "../models/User.js";
import { v4 as uuidv4 } from "uuid";
import { ApiError } from "../utils/response.js";
import { aiService } from "../services/aiService.js";
import { CONSTANTS } from "../config/constants.js";
import { logger } from "../utils/logger.js";

const validateTitle = (title) => {
  if (title === undefined || title === null) return null;
  if (typeof title !== "string") {
    throw new ApiError(400, "Thread title must be a string");
  }
  const trimmed = title.trim();
  if (trimmed.length > 200) {
    throw new ApiError(400, "Thread title cannot exceed 200 characters");
  }
  return trimmed;
};

const validateModelMode = (modelMode) => {
  if (modelMode === undefined || modelMode === null) return null;
  if (
    typeof modelMode !== "string" ||
    !CONSTANTS.VALID_MODEL_MODES.includes(modelMode)
  ) {
    throw new ApiError(400, "Invalid model mode");
  }
  return modelMode;
};

export const chatController = {
  // ✅ Get all threads for user (optimized: excludes full message history from wire)
  getThreads: async (req, res, next) => {
    try {
      const userId = req.user?.id || req.user?._id;
      if (!userId) throw new ApiError(401, "Unauthorized");

      // Clamp pagination strictly to prevent negative $skip or unbounded $limit DoS
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
      const skip = (page - 1) * limit;

      const userObjectId = mongoose.Types.ObjectId.isValid(userId)
        ? new mongoose.Types.ObjectId(userId)
        : userId;

      const [threads, total] = await Promise.all([
        Thread.aggregate([
          { $match: { userId: userObjectId, archived: { $ne: true } } },
          { $sort: { updatedAt: -1 } },
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              _id: 0,
              threadId: 1,
              title: 1,
              updatedAt: 1,
              createdAt: 1,
              settings: 1,
              messageCount: { $size: { $ifNull: ["$messages", []] } },
              lastMessage: {
                $let: {
                  vars: {
                    lastItem: { $arrayElemAt: ["$messages", -1] },
                  },
                  in: {
                    $substrCP: [
                      { $ifNull: ["$$lastItem.content", ""] },
                      0,
                      100,
                    ],
                  },
                },
              },
            },
          },
        ]),
        Thread.countDocuments({ userId: userObjectId, archived: { $ne: true } }),
      ]);

      res.status(200).json({
        threads,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (err) {
      next(err);
    }
  },

  // ✅ Get a specific thread
  getThread: async (req, res, next) => {
    try {
      const { threadId } = req.params;
      const userId = req.user?.id || req.user?._id;
      if (!userId) throw new ApiError(401, "Unauthorized");

      const thread = await Thread.findOne({ threadId, userId }).lean();
      if (!thread) throw new ApiError(404, "Thread not found");

      res.status(200).json({
        threadId: thread.threadId,
        title: thread.title,
        messages: thread.messages,
        settings: thread.settings,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
      });
    } catch (err) {
      next(err);
    }
  },

  // ✅ Create new thread
  createThread: async (req, res, next) => {
    try {
      const { title, modelMode } = req.body;
      const userId = req.user?.id || req.user?._id;
      if (!userId) throw new ApiError(401, "Unauthorized");

      const validatedTitle = validateTitle(title);
      const validatedModel = validateModelMode(modelMode);

      const user = await User.findById(userId).select("preferences.aiModel");
      const preferredModel = validatedModel || user?.preferences?.aiModel || "fast";

      const threadId = uuidv4();

      const thread = new Thread({
        threadId,
        title: validatedTitle || "New Chat",
        messages: [],
        userId,
        settings: {
          model: preferredModel,
        },
      });

      await thread.save();
      logger.info(`Thread created: ${threadId} with model: ${preferredModel}`);

      res.status(201).json({
        threadId: thread.threadId,
        title: thread.title,
        settings: thread.settings,
        createdAt: thread.createdAt,
      });
    } catch (err) {
      next(err);
    }
  },

  // ✅ Update thread title or settings
  updateThread: async (req, res, next) => {
    try {
      const { threadId } = req.params;
      const { title, modelMode } = req.body;
      const userId = req.user?.id || req.user?._id;
      if (!userId) throw new ApiError(401, "Unauthorized");

      const validatedTitle = validateTitle(title);
      const validatedModel = validateModelMode(modelMode);

      const updateData = { updatedAt: new Date() };

      if (validatedTitle && validatedTitle.length > 0) {
        updateData.title = validatedTitle;
      }

      if (validatedModel) {
        updateData["settings.model"] = validatedModel;
      }

      const thread = await Thread.findOneAndUpdate(
        { threadId, userId },
        { $set: updateData },
        { new: true, runValidators: true }
      );

      if (!thread) throw new ApiError(404, "Thread not found");

      res.status(200).json({
        threadId: thread.threadId,
        title: thread.title,
        settings: thread.settings,
        updatedAt: thread.updatedAt,
      });
    } catch (err) {
      next(err);
    }
  },

  // ✅ Delete thread
  deleteThread: async (req, res, next) => {
    try {
      const { threadId } = req.params;
      const userId = req.user?.id || req.user?._id;
      if (!userId) throw new ApiError(401, "Unauthorized");

      const deletedThread = await Thread.findOneAndDelete({ threadId, userId });
      if (!deletedThread) throw new ApiError(404, "Thread not found");

      logger.info(`Thread deleted: ${threadId}`);
      res.status(200).json({
        success: true,
        message: "Thread deleted successfully",
        threadId,
      });
    } catch (err) {
      next(err);
    }
  },

  // ✅ Send message (guest + logged-in) with model selection
  sendMessage: async (req, res, next) => {
    try {
      const { threadId, message, modelMode } = req.body;
      const userId = req.user?.id || req.user?._id;
      const isAuthenticated = Boolean(userId);

      if (typeof message !== "string" || message.trim().length === 0) {
        throw new ApiError(400, "Message content is required");
      }

      const trimmedMessage = message.trim();
      const validatedModel = validateModelMode(modelMode);

      // 🌐 Guest Chat Flow
      if (!isAuthenticated) {
        logger.info("Guest AI Request");

        const conversation = [{ role: "user", content: trimmedMessage }];
        const selectedModel = validatedModel || "fast";
        const assistantReply = await aiService.getAIResponse(
          conversation,
          selectedModel
        );

        return res.status(200).json({
          success: true,
          message: {
            role: "assistant",
            content: assistantReply,
            timestamp: new Date(),
          },
          modelUsed: selectedModel,
        });
      }

      // 👤 Logged-in Chat Flow
      let thread;
      if (threadId) {
        if (typeof threadId !== "string") {
          throw new ApiError(400, "Invalid thread ID format");
        }
        thread = await Thread.findOne({ threadId, userId });
        if (!thread) throw new ApiError(404, "Thread not found. Please create a thread first.");
        if (thread.messages.length >= 999) {
          throw new ApiError(
            400,
            "This thread has reached the maximum message limit (1000). Please start a new chat."
          );
        }
      } else {
        // Auto-create thread for logged-in user on first message
        const newThreadId = uuidv4();
        const user = await User.findById(userId).select("preferences.aiModel");
        const preferredModel = validatedModel || user?.preferences?.aiModel || "fast";

        thread = new Thread({
          threadId: newThreadId,
          title:
            trimmedMessage.slice(0, 45) + (trimmedMessage.length > 45 ? "..." : ""),
          messages: [],
          userId,
          settings: {
            model: preferredModel,
          },
        });
      }

      // Save user message only in memory until AI succeeds
      const userMessage = { role: "user", content: trimmedMessage };
      thread.messages.push(userMessage);

      const conversationHistory = thread.messages
        .filter((msg) => msg.role === "user" || msg.role === "assistant")
        .map((msg) => ({
          role: msg.role,
          content: msg.content,
        }));

      // Get model preference (from request, thread, or user)
      let selectedModel = validatedModel || thread.settings?.model;
      if (!selectedModel || !CONSTANTS.VALID_MODEL_MODES.includes(selectedModel)) {
        const user = await User.findById(userId).select("preferences.aiModel");
        selectedModel = user?.preferences?.aiModel || "fast";
      }

      // Get AI response (throws ApiError(503) on failure — never saved to DB)
      const assistantReply = await aiService.getAIResponse(
        conversationHistory,
        selectedModel
      );
      const assistantMessage = {
        role: "assistant",
        content: assistantReply.slice(0, 32000),
        metadata: {
          model: selectedModel,
        },
      };
      thread.messages.push(assistantMessage);

      // Auto title generation if thread has default title
      if (thread.title === "New Chat" && thread.messages.length >= 2) {
        thread.title =
          trimmedMessage.slice(0, 45) + (trimmedMessage.length > 45 ? "..." : "");
      }

      thread.updatedAt = new Date();
      await thread.save();

      logger.info(`Message sent in thread: ${thread.threadId} using model: ${selectedModel}`);

      res.status(200).json({
        success: true,
        message: {
          role: "assistant",
          content: assistantMessage.content,
          timestamp: new Date(),
          metadata: { model: selectedModel },
        },
        threadId: thread.threadId,
        title: thread.title,
        modelUsed: selectedModel,
      });
    } catch (err) {
      next(err);
    }
  },

  // ✅ Clear all messages in thread
  clearMessages: async (req, res, next) => {
    try {
      const { threadId } = req.params;
      const userId = req.user?.id || req.user?._id;
      if (!userId) throw new ApiError(401, "Unauthorized");

      const thread = await Thread.findOneAndUpdate(
        { threadId, userId },
        { $set: { messages: [], updatedAt: new Date() } },
        { new: true }
      );

      if (!thread) throw new ApiError(404, "Thread not found");

      res.status(200).json({
        success: true,
        message: "All messages cleared",
        threadId,
      });
    } catch (err) {
      next(err);
    }
  },

  // 🆕 Get available AI models
  getAvailableModels: async (req, res, next) => {
    try {
      const models = aiService.getAvailableModels();
      res.status(200).json({
        success: true,
        models,
      });
    } catch (err) {
      next(err);
    }
  },

  // 🆕 Update user's default model preference
  updateModelPreference: async (req, res, next) => {
    try {
      const { modelMode } = req.body;
      const userId = req.user?.id || req.user?._id;
      if (!userId) throw new ApiError(401, "Unauthorized");

      const validatedModel = validateModelMode(modelMode);
      if (!validatedModel) {
        throw new ApiError(400, "Invalid model mode");
      }

      const user = await User.findByIdAndUpdate(
        userId,
        { $set: { "preferences.aiModel": validatedModel } },
        { new: true, runValidators: true }
      );

      if (!user) throw new ApiError(404, "User not found");

      res.status(200).json({
        success: true,
        message: "Model preference updated",
        preference: user.preferences.aiModel,
      });
    } catch (err) {
      next(err);
    }
  },
};
