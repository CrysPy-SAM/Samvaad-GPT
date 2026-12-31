import mongoose from "mongoose";
import Thread from "../models/Thread.js";
import User from "../models/User.js";
import { v4 as uuidv4 } from "uuid";
import { ApiError } from "../utils/response.js";
import { aiService, DEFAULT_SYSTEM_PROMPT } from "../services/aiService.js";
import { ragService } from "../services/ragService.js";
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

      const matchQuery = { userId: userObjectId, archived: { $ne: true } };

      // Safe escaped search query across title & message content
      if (typeof req.query.q === "string" && req.query.q.trim().length > 0) {
        const safeQ = req.query.q.trim().slice(0, 100);
        const escapedQ = safeQ.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        matchQuery.$or = [
          { title: { $regex: escapedQ, $options: "i" } },
          { "messages.content": { $regex: escapedQ, $options: "i" } },
        ];
      }

      const [threads, total] = await Promise.all([
        Thread.aggregate([
          { $match: matchQuery },
          { $sort: { pinned: -1, updatedAt: -1 } },
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              _id: 0,
              threadId: 1,
              title: 1,
              pinned: { $ifNull: ["$pinned", false] },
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
        Thread.countDocuments(matchQuery),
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
      const { title, modelMode, pinned } = req.body;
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

      if (pinned !== undefined) {
        if (typeof pinned !== "boolean") {
          throw new ApiError(400, "pinned must be a boolean");
        }
        updateData.pinned = pinned;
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
        pinned: Boolean(thread.pinned),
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

      await ragService.deleteThreadChunks({ userId, threadId }).catch((err) => {
        logger.warn("⚠️ Failed to delete RAG chunks for thread:", err.message);
      });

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

  // ✅ Send message (guest + logged-in) with model selection, persona & optional web search
  sendMessage: async (req, res, next) => {
    try {
      const { threadId, message, modelMode, webSearch, persona } = req.body;
      const userId = req.user?.id || req.user?._id;
      const isAuthenticated = Boolean(userId);
      const enableWebSearch = webSearch === true;
      const activePersona =
        typeof persona === "string" && CONSTANTS.VALID_PERSONAS.includes(persona)
          ? persona
          : "default";

      if (typeof message !== "string" || message.trim().length === 0) {
        throw new ApiError(400, "Message content is required");
      }

      const trimmedMessage = message.trim();
      const validatedModel = validateModelMode(modelMode);

      // 🌐 Guest Chat Flow
      if (!isAuthenticated) {
        logger.info("Guest AI Request");

        const conversation = [{ role: "user", content: trimmedMessage }];
        const selectedModel = enableWebSearch ? "pro" : validatedModel || "fast";
        const aiResult = await aiService.getAIResponse(
          conversation,
          selectedModel,
          null,
          { webSearch: enableWebSearch, persona: activePersona }
        );
        const assistantReply = typeof aiResult === "string" ? aiResult : aiResult.text;
        const webSources = typeof aiResult === "string" ? [] : aiResult.webSources || [];

        return res.status(200).json({
          success: true,
          message: {
            role: "assistant",
            content: assistantReply,
            timestamp: new Date(),
            metadata: {
              model: selectedModel,
              ...(webSources.length > 0 ? { webSources } : {}),
            },
          },
          modelUsed: selectedModel,
          ...(webSources.length > 0 ? { webSources } : {}),
        });
      }

      // 👤 Logged-in Chat Flow
      let thread;
      let isNewThread = false;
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
        isNewThread = true;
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

      // Retrieve relevant RAG document chunks if this thread has indexed files
      let systemPrompt = null;
      let ragSources = [];
      try {
        const ragResult = await ragService.retrieveRelevantChunks({
          userId,
          threadId: thread.threadId,
          query: trimmedMessage,
          topK: 4,
        });
        if (ragResult.chunks.length > 0) {
          systemPrompt = ragService.buildRagSystemPrompt(
            DEFAULT_SYSTEM_PROMPT,
            ragResult.chunks
          );
          ragSources = ragResult.chunks.map((c) => ({
            filename: c.filename,
            chunkIndex: c.chunkIndex,
            score: c.score,
          }));
        }
      } catch (ragErr) {
        logger.warn("⚠️ RAG retrieval skipped:", ragErr.message);
      }

      // Get AI response (throws ApiError(503) on failure — never saved to DB)
      const effectiveModel = enableWebSearch ? "pro" : selectedModel;
      const aiResult = await aiService.getAIResponse(
        conversationHistory,
        effectiveModel,
        systemPrompt,
        { webSearch: enableWebSearch, persona: activePersona }
      );
      const assistantReply = typeof aiResult === "string" ? aiResult : aiResult.text;
      const webSources = typeof aiResult === "string" ? [] : aiResult.webSources || [];
      const assistantMessage = {
        role: "assistant",
        content: assistantReply.slice(0, 32000),
        metadata: {
          model: effectiveModel,
          ...(ragSources.length > 0 ? { sources: ragSources } : {}),
          ...(webSources.length > 0 ? { webSources } : {}),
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

      // Non-blocking AI smart title polish for new threads
      if (isNewThread) {
        const createdThreadId = thread.threadId;
        aiService.generateChatTitle(trimmedMessage).then((smartTitle) => {
          if (smartTitle) {
            Thread.findOneAndUpdate(
              { threadId: createdThreadId, userId },
              { $set: { title: smartTitle } }
            ).catch(() => {});
          }
        });
      }

      logger.info(`Message sent in thread: ${thread.threadId} using model: ${effectiveModel}`);

      res.status(200).json({
        success: true,
        message: {
          role: "assistant",
          content: assistantMessage.content,
          timestamp: new Date(),
          metadata: assistantMessage.metadata,
        },
        threadId: thread.threadId,
        title: thread.title,
        modelUsed: effectiveModel,
        ...(ragSources.length > 0 ? { sources: ragSources } : {}),
        ...(webSources.length > 0 ? { webSources } : {}),
      });
    } catch (err) {
      next(err);
    }
  },

  // ⚡ Real-time SSE streaming chat endpoint (guest + logged-in + regenerate)
  streamMessage: async (req, res, next) => {
    const abortController = new AbortController();
    let streamStarted = false;

    const writeSSE = (payload) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const {
        threadId,
        message,
        modelMode,
        regenerate,
        webSearch,
        persona,
        editMessageIndex,
      } = req.body;
      const userId = req.user?.id || req.user?._id;
      const isAuthenticated = Boolean(userId);
      const isRegenerate = regenerate === true;
      const isEdit =
        Number.isInteger(editMessageIndex) && editMessageIndex >= 0;
      const enableWebSearch = webSearch === true;
      const activePersona =
        typeof persona === "string" && CONSTANTS.VALID_PERSONAS.includes(persona)
          ? persona
          : "default";

      if (typeof message !== "string" || message.trim().length === 0) {
        throw new ApiError(400, "Message content is required");
      }

      const trimmedMessage = message.trim();
      const validatedModel = validateModelMode(modelMode);

      let thread = null;
      let isNewThread = false;
      let selectedModel = enableWebSearch ? "pro" : validatedModel || "fast";
      let conversationHistory = [];
      let userMessageText = trimmedMessage;

      if (!isAuthenticated) {
        // Guest stream flow
        conversationHistory = [{ role: "user", content: trimmedMessage }];
      } else {
        if (threadId) {
          if (typeof threadId !== "string") {
            throw new ApiError(400, "Invalid thread ID format");
          }
          thread = await Thread.findOne({ threadId, userId });
          if (!thread) {
            throw new ApiError(404, "Thread not found. Please create a thread first.");
          }
          if (!isRegenerate && thread.messages.length >= 999) {
            throw new ApiError(
              400,
              "This thread has reached the maximum message limit (1000). Please start a new chat."
            );
          }
        } else {
          if (isRegenerate || isEdit) {
            throw new ApiError(
              400,
              `threadId is required to ${isEdit ? "edit" : "regenerate"} a message`
            );
          }
          isNewThread = true;
          const user = await User.findById(userId).select("preferences.aiModel");
          const preferredModel = validatedModel || user?.preferences?.aiModel || "fast";
          thread = new Thread({
            threadId: uuidv4(),
            title:
              trimmedMessage.slice(0, 45) +
              (trimmedMessage.length > 45 ? "..." : ""),
            messages: [],
            userId,
            settings: { model: preferredModel },
          });
        }

        if (isEdit) {
          if (
            editMessageIndex >= thread.messages.length ||
            thread.messages[editMessageIndex].role !== "user"
          ) {
            throw new ApiError(400, "Invalid user message index to edit");
          }
          // Truncate conversation from the edited user message onward and re-branch cleanly
          thread.messages = thread.messages.slice(0, editMessageIndex);
          thread.messages.push({
            role: "user",
            content: trimmedMessage,
            timestamp: new Date(),
            metadata: {
              edited: true,
              editedAt: new Date(),
            },
          });
          userMessageText = trimmedMessage;
        } else if (isRegenerate) {
          // Pop trailing assistant turn so we regenerate without duplicating the user turn
          if (
            thread.messages.length > 0 &&
            thread.messages[thread.messages.length - 1].role === "assistant"
          ) {
            thread.messages.pop();
          }
          const lastUserMsg = [...thread.messages]
            .reverse()
            .find((m) => m.role === "user");
          if (!lastUserMsg) {
            throw new ApiError(400, "No user message found to regenerate");
          }
          userMessageText = lastUserMsg.content;
        } else {
          thread.messages.push({ role: "user", content: trimmedMessage });
        }

        conversationHistory = thread.messages
          .filter((msg) => msg.role === "user" || msg.role === "assistant")
          .map((msg) => ({ role: msg.role, content: msg.content }));

        selectedModel = validatedModel || thread.settings?.model;
        if (!selectedModel || !CONSTANTS.VALID_MODEL_MODES.includes(selectedModel)) {
          const user = await User.findById(userId).select("preferences.aiModel");
          selectedModel = user?.preferences?.aiModel || "fast";
        }
      }

      // Open SSE stream only after all validation & authorization checks succeed
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no"); // disable proxy buffering (Nginx/Render)
      if (typeof res.flushHeaders === "function") {
        res.flushHeaders();
      }
      streamStarted = true;

      // Abort upstream AI request immediately if client disconnects / clicks Stop
      const onClose = () => {
        if (!res.writableEnded) {
          abortController.abort(new Error("Client disconnected"));
        }
      };
      res.on("close", onClose);

      try {
        writeSSE({
          type: "meta",
          ...(thread ? { threadId: thread.threadId, title: thread.title } : {}),
          modelUsed: selectedModel,
        });

        // Retrieve relevant RAG chunks for authenticated thread Q&A
        let systemPrompt = null;
        let ragSources = [];
        if (thread && userId) {
          try {
            const ragResult = await ragService.retrieveRelevantChunks({
              userId,
              threadId: thread.threadId,
              query: userMessageText,
              topK: 4,
            });
            if (ragResult.chunks.length > 0) {
              systemPrompt = ragService.buildRagSystemPrompt(
                DEFAULT_SYSTEM_PROMPT,
                ragResult.chunks
              );
              ragSources = ragResult.chunks.map((c) => ({
                filename: c.filename,
                chunkIndex: c.chunkIndex,
                score: c.score,
              }));
            }
          } catch (ragErr) {
            logger.warn("⚠️ RAG stream retrieval skipped:", ragErr.message);
          }
        }

        const effectiveModel = enableWebSearch ? "pro" : selectedModel;
        const result = await aiService.streamAIResponse(
          conversationHistory,
          effectiveModel,
          {
            signal: abortController.signal,
            systemPrompt,
            webSearch: enableWebSearch,
            persona: activePersona,
            onChunk: (token) => {
              writeSSE({ type: "token", content: token });
            },
          }
        );

        if (result.aborted || abortController.signal.aborted) {
          if (!res.writableEnded) res.end();
          return;
        }

        const safeReply = result.text.slice(0, 32000);
        const webSources = Array.isArray(result.webSources) ? result.webSources : [];
        const msgMetadata = {
          model: effectiveModel,
          ...(ragSources.length > 0 ? { sources: ragSources } : {}),
          ...(webSources.length > 0 ? { webSources } : {}),
        };
        const assistantMessage = {
          role: "assistant",
          content: safeReply,
          timestamp: new Date(),
          metadata: msgMetadata,
        };

        if (thread) {
          thread.messages.push({
            role: "assistant",
            content: safeReply,
            metadata: msgMetadata,
          });

          if (thread.title === "New Chat" && thread.messages.length >= 2) {
            thread.title =
              userMessageText.slice(0, 45) +
              (userMessageText.length > 45 ? "..." : "");
          }

          thread.updatedAt = new Date();
          await thread.save();
        }

        writeSSE({
          type: "done",
          message: assistantMessage,
          ...(thread ? { threadId: thread.threadId, title: thread.title, isNewThread } : {}),
          modelUsed: effectiveModel,
          ...(ragSources.length > 0 ? { sources: ragSources } : {}),
          ...(webSources.length > 0 ? { webSources } : {}),
        });

        if (!res.writableEnded) res.end();

        // Fire-and-forget smart 3–5 word title generation (0ms latency added to user stream)
        if (thread && isNewThread) {
          const createdThreadId = thread.threadId;
          aiService.generateChatTitle(userMessageText).then((smartTitle) => {
            if (smartTitle) {
              Thread.findOneAndUpdate(
                { threadId: createdThreadId, userId },
                { $set: { title: smartTitle } }
              ).catch(() => {});
            }
          });
        }
      } finally {
        res.off("close", onClose);
      }
    } catch (err) {
      if (!streamStarted) {
        return next(err);
      }
      const message =
        err instanceof ApiError
          ? err.message
          : "AI streaming failed. Please try again.";
      writeSSE({ type: "error", error: message });
      if (!res.writableEnded) res.end();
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

      await ragService.deleteThreadChunks({ userId, threadId }).catch((err) => {
        logger.warn("⚠️ Failed to clear RAG chunks for thread:", err.message);
      });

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
