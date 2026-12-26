import { v4 as uuidv4 } from "uuid";
import Thread from "../models/Thread.js";
import { fileService, sanitizeFilename } from "../services/fileService.js";
import { ragService } from "../services/ragService.js";
import { ApiError } from "../utils/response.js";
import { logger } from "../utils/logger.js";

const THREAD_ID_REGEX = /^[a-zA-Z0-9_-]{8,80}$/;

export const fileController = {
  analyzeFile: async (req, res, next) => {
    let filePath = null;

    try {
      if (!req.file) {
        throw new ApiError(400, "No file uploaded");
      }

      filePath = req.file.path;
      const fileType = req.file.mimetype;
      const filename = req.file.originalname;
      const safeName = sanitizeFilename(filename);
      const userId = req.user?.id || req.user?._id;
      const rawThreadId = req.body?.threadId;

      let thread = null;
      if (rawThreadId !== undefined && rawThreadId !== null && rawThreadId !== "") {
        if (typeof rawThreadId !== "string" || !THREAD_ID_REGEX.test(rawThreadId)) {
          throw new ApiError(400, "Invalid thread ID format");
        }
        thread = await Thread.findOne({ threadId: rawThreadId, userId });
        if (!thread) {
          throw new ApiError(404, "Thread not found");
        }
        if (thread.messages.length >= 998) {
          throw new ApiError(
            400,
            "This thread has reached the maximum message limit (1000). Please start a new chat."
          );
        }
      }

      logger.info(`Processing file: ${safeName} (${fileType})`);

      // Smart analysis: Gemini Vision for images & scanned PDFs, fast parser for text/code/text-PDFs
      const { content, analysis, method } = await fileService.processAndAnalyze(
        filePath,
        fileType,
        safeName
      );

      if (!analysis || analysis.trim().length === 0) {
        throw new ApiError(400, "File appears to be empty or unreadable");
      }

      const metadata = fileService.getMetadata(req.file, content.length);

      // Persist file context + AI analysis inside the user's Thread so follow-up Q&A works!
      let savedThreadId = null;
      let savedTitle = null;
      let userMessage = null;
      let assistantMessage = null;

      if (userId) {
        if (!thread) {
          thread = new Thread({
            threadId: uuidv4(),
            title: `File: ${safeName}`.slice(0, 50),
            messages: [],
            userId,
            settings: { model: "fast" },
          });
        }

        // Embed a compact preview in the user message; full searchable document goes into RAG DocumentChunk!
        const excerpt =
          method === "Gemini Vision" || method === "Gemini Vision (PDF)"
            ? `📎 Uploaded **${safeName}** (${metadata.sizeFormatted}) for analysis.`
            : `📎 Uploaded **${safeName}** (${metadata.sizeFormatted}) for analysis and Q&A.`;

        const safeUserContent = excerpt.slice(0, 32000);
        const safeAssistantContent = `📄 **File Analysis: ${safeName}**\n\n${analysis}`.slice(
          0,
          32000
        );

        const now = new Date();
        userMessage = {
          role: "user",
          content: safeUserContent,
          timestamp: now,
        };
        assistantMessage = {
          role: "assistant",
          content: safeAssistantContent,
          timestamp: now,
          metadata: { model: method },
        };

        thread.messages.push(userMessage, assistantMessage);
        if (thread.title === "New Chat") {
          thread.title = `File: ${safeName}`.slice(0, 50);
        }
        thread.updatedAt = now;
        await thread.save();

        savedThreadId = thread.threadId;
        savedTitle = thread.title;
      }

      // Index full extracted document content into RAG chunks (hybrid semantic + keyword fallback)
      let ragInfo = { indexedChunks: 0, mode: "none" };
      if (savedThreadId && userId && content && content.trim().length > 0) {
        try {
          ragInfo = await ragService.indexDocument({
            userId,
            threadId: savedThreadId,
            filename: safeName,
            content,
          });
        } catch (ragErr) {
          logger.warn("⚠️ RAG indexing skipped:", ragErr.message);
        }
      }

      res.status(200).json({
        success: true,
        analysis,
        metadata,
        extractionMethod: method,
        rag: ragInfo,
        contentPreview:
          content.slice(0, 500) + (content.length > 500 ? "..." : ""),
        ...(savedThreadId
          ? {
              threadId: savedThreadId,
              title: savedTitle,
              userMessage,
              assistantMessage,
            }
          : {}),
      });
    } catch (err) {
      next(err);
    } finally {
      if (filePath) {
        await fileService.cleanup(filePath);
      }
    }
  },

  getFileInfo: async (req, res, next) => {
    let filePath = null;

    try {
      if (!req.file) {
        throw new ApiError(400, "No file uploaded");
      }

      filePath = req.file.path;
      const metadata = fileService.getMetadata(req.file, 0);

      res.status(200).json({
        success: true,
        metadata,
      });
    } catch (err) {
      next(err);
    } finally {
      if (filePath) {
        await fileService.cleanup(filePath);
      }
    }
  },
};
