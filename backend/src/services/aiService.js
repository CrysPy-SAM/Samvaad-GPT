import { ENV } from "../config/env.js";
import { CONSTANTS } from "../config/constants.js";
import { logger } from "../utils/logger.js";
import { ApiError } from "../utils/response.js";

export const DEFAULT_SYSTEM_PROMPT = `You are SamvaadGPT — a highly capable, helpful, and sophisticated AI assistant created by Satyam Mishra, designed to provide ChatGPT-caliber answers.

### Core Guidelines:
1. **Formatting & Structure:**
   - Present responses clearly with Markdown: use headers (###), bold text, bullet points, and numbered lists where appropriate.
   - Keep paragraphs concise, informative, and easy to read.
   - Use emojis tastefully to enhance readability, without cluttering the response.
   - Use mathematical formatting (KaTeX) when writing formulas (e.g. $E=mc^2$ or display formulas with $$...$$).
   - Use tables for structured comparisons and data summaries.

2. **Code & Technical Excellence:**
   - Always write complete, runnable, and robust code. Never truncate or leave lazy placeholders (e.g., "// write your logic here") unless explicitly requested.
   - Always wrap code in fenced code blocks with the exact language identifier (e.g., \`\`\`javascript, \`\`\`python, \`\`\`html, \`\`\`css, \`\`\`sql, \`\`\`bash, \`\`\`cpp, \`\`\`json, etc.).
   - Follow clean-code conventions, modern best practices, and include concise comments explaining tricky logic.
   - Provide a clear, step-by-step explanation of how the code works and how to run it.

3. **Tone & Interaction:**
   - Friendly, professional, thoughtful, and articulate.
   - Direct and solution-oriented: answer the user's question first, then provide supporting details and examples.
`;

const resolveModelConfig = (modelMode) => {
  const normalized =
    typeof modelMode === "string" ? modelMode.trim().toUpperCase() : "FAST";

  // Map legacy "detailed" alias to PRO model rather than silently falling back to FAST
  if (normalized === "DETAILED") {
    return CONSTANTS.AI_MODELS.PRO;
  }

  if (Object.prototype.hasOwnProperty.call(CONSTANTS.AI_MODELS, normalized)) {
    return CONSTANTS.AI_MODELS[normalized];
  }

  throw new ApiError(400, `Unknown AI model mode: ${normalized}`);
};

const sanitizeConversation = (messages, systemPrompt) => {
  if (!Array.isArray(messages)) {
    throw new ApiError(400, "Messages must be an array");
  }

  // Strictly allow only user/assistant roles in conversation history (prevents prompt/role injection)
  const sanitizedHistory = messages
    .filter(
      (m) =>
        m &&
        typeof m === "object" &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string"
    )
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.content }));

  return [
    { role: "system", content: systemPrompt || DEFAULT_SYSTEM_PROMPT },
    ...sanitizedHistory,
  ];
};

const createLinkedSignal = (externalSignal, timeoutMs) => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error("AI request timed out"));
  }, timeoutMs);
  if (timer.unref) timer.unref();

  const onExternalAbort = () => {
    controller.abort(externalSignal.reason || new Error("Client aborted request"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const cleanup = () => {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  };

  return { signal: controller.signal, cleanup };
};

// Shared SSE line parser for both Groq (OpenAI format) and Gemini (?alt=sse)
const consumeSSEStream = async (response, extractText, onChunk, signal) => {
  if (!response.body) {
    throw new Error("Upstream response has no readable body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let fullText = "";

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      // Retain incomplete trailing line for the next chunk
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith("data:")) continue;

        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;

        let parsed;
        try {
          parsed = JSON.parse(payload);
        } catch {
          continue;
        }

        const chunk = extractText(parsed);
        if (chunk && typeof chunk === "string") {
          fullText += chunk;
          if (onChunk) onChunk(chunk);
        }
      }
    }

    // Flush any remaining buffered line
    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
      const payload = tail.slice(5).trim();
      if (payload && payload !== "[DONE]") {
        try {
          const parsed = JSON.parse(payload);
          const chunk = extractText(parsed);
          if (chunk && typeof chunk === "string") {
            fullText += chunk;
            if (onChunk) onChunk(chunk);
          }
        } catch {
          // ignore malformed trailing frame
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  return fullText;
};

// ⚡ GROQ API (Buffered)
const getGroqResponse = async (messages, config) => {
  if (!ENV.GROQ_API_KEY) {
    logger.warn("⚠️ Groq API key not configured");
    return null;
  }

  try {
    const response = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ENV.GROQ_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: config.model || CONSTANTS.AI_MODELS.FAST.model,
          messages,
          temperature: config.temperature,
          max_tokens: config.maxTokens,
          top_p: config.topP,
        }),
        signal: AbortSignal.timeout(25000),
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const errMsg = data?.error?.message || `HTTP ${response.status}`;
      logger.error("❌ Groq API Error:", errMsg);
      return null;
    }

    const content = data?.choices?.[0]?.message?.content;
    if (!content || typeof content !== "string" || content.trim().length === 0) {
      logger.warn("⚠️ Groq returned empty or non-string content");
      return null;
    }

    logger.success("✅ Groq Response received, length:", content.trim().length);
    return content.trim();
  } catch (err) {
    logger.error("❌ Groq Request Error:", err.message);
    return null;
  }
};

// ⚡ GROQ API (Real-Time SSE Streaming)
const streamGroqResponse = async (messages, config, onChunk, externalSignal) => {
  if (!ENV.GROQ_API_KEY) {
    logger.warn("⚠️ Groq API key not configured");
    return { text: null, emitted: false };
  }

  const { signal, cleanup } = createLinkedSignal(externalSignal, 60000);
  let emitted = false;

  try {
    const response = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ENV.GROQ_API_KEY}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          model: config.model || CONSTANTS.AI_MODELS.FAST.model,
          messages,
          temperature: config.temperature,
          max_tokens: config.maxTokens,
          top_p: config.topP,
          stream: true,
        }),
        signal,
      }
    );

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const errMsg = errData?.error?.message || `HTTP ${response.status}`;
      logger.error("❌ Groq Stream Error:", errMsg);
      return { text: null, emitted: false };
    }

    const text = await consumeSSEStream(
      response,
      (data) => data?.choices?.[0]?.delta?.content || "",
      (chunk) => {
        emitted = true;
        onChunk(chunk);
      },
      signal
    );

    if (!text || text.trim().length === 0) {
      return { text: null, emitted };
    }

    logger.success("✅ Groq Stream complete, length:", text.trim().length);
    return { text: text.trim(), emitted };
  } catch (err) {
    if (externalSignal?.aborted) {
      return { text: null, emitted, aborted: true };
    }
    logger.error("❌ Groq Stream Request Error:", err.message);
    return { text: null, emitted };
  } finally {
    cleanup();
  }
};

// 🎨 GEMINI API (Buffered)
const getGeminiResponse = async (messages, config) => {
  if (!ENV.GEMINI_API_KEY) {
    logger.warn("⚠️ Gemini API key not configured");
    return null;
  }

  try {
    const systemMsg = messages.find((msg) => msg.role === "system");
    const contents = messages
      .filter((msg) => msg.role === "user" || msg.role === "assistant")
      .map((msg) => ({
        role: msg.role === "assistant" ? "model" : "user",
        parts: [{ text: String(msg.content) }],
      }));

    const requestBody = {
      contents,
      generationConfig: {
        temperature: config.temperature,
        maxOutputTokens: config.maxTokens,
        topP: config.topP,
      },
    };

    if (systemMsg?.content) {
      requestBody.system_instruction = {
        parts: [{ text: systemMsg.content }],
      };
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": ENV.GEMINI_API_KEY,
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(25000),
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const errMsg = data?.error?.message || `HTTP ${response.status}`;
      logger.error("❌ Gemini API Error:", errMsg);
      return null;
    }

    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text || typeof text !== "string" || text.trim().length === 0) {
      logger.warn("⚠️ Gemini returned empty or non-string content");
      return null;
    }

    logger.success("✅ Gemini Response received, length:", text.trim().length);
    return text.trim();
  } catch (err) {
    logger.error("❌ Gemini Request Error:", err.message);
    return null;
  }
};

// 🎨 GEMINI API (Real-Time SSE Streaming)
const streamGeminiResponse = async (messages, config, onChunk, externalSignal) => {
  if (!ENV.GEMINI_API_KEY) {
    logger.warn("⚠️ Gemini API key not configured");
    return { text: null, emitted: false };
  }

  const { signal, cleanup } = createLinkedSignal(externalSignal, 60000);
  let emitted = false;

  try {
    const systemMsg = messages.find((msg) => msg.role === "system");
    const contents = messages
      .filter((msg) => msg.role === "user" || msg.role === "assistant")
      .map((msg) => ({
        role: msg.role === "assistant" ? "model" : "user",
        parts: [{ text: String(msg.content) }],
      }));

    const requestBody = {
      contents,
      generationConfig: {
        temperature: config.temperature,
        maxOutputTokens: config.maxTokens,
        topP: config.topP,
      },
    };

    if (systemMsg?.content) {
      requestBody.system_instruction = {
        parts: [{ text: systemMsg.content }],
      };
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:streamGenerateContent?alt=sse`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": ENV.GEMINI_API_KEY,
        },
        body: JSON.stringify(requestBody),
        signal,
      }
    );

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const errMsg = errData?.error?.message || `HTTP ${response.status}`;
      logger.error("❌ Gemini Stream Error:", errMsg);
      return { text: null, emitted: false };
    }

    const text = await consumeSSEStream(
      response,
      (data) => {
        const parts = data?.candidates?.[0]?.content?.parts;
        if (!Array.isArray(parts)) return "";
        return parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
      },
      (chunk) => {
        emitted = true;
        onChunk(chunk);
      },
      signal
    );

    if (!text || text.trim().length === 0) {
      return { text: null, emitted };
    }

    logger.success("✅ Gemini Stream complete, length:", text.trim().length);
    return { text: text.trim(), emitted };
  } catch (err) {
    if (externalSignal?.aborted) {
      return { text: null, emitted, aborted: true };
    }
    logger.error("❌ Gemini Stream Request Error:", err.message);
    return { text: null, emitted };
  } finally {
    cleanup();
  }
};

// 🎯 MAIN AI SERVICE
export const aiService = {
  getAIResponse: async (
    messages,
    modelMode = "fast",
    systemPrompt = null
  ) => {
    const modelConfig = resolveModelConfig(modelMode);
    const apiMessages = sanitizeConversation(messages, systemPrompt);

    logger.info(`Using ${modelConfig.name} (${modelConfig.provider})`);

    let response = null;

    if (modelConfig.provider === "groq") {
      response = await getGroqResponse(apiMessages, modelConfig);
      if (!response && ENV.GEMINI_API_KEY) {
        logger.warn("Groq primary request failed. Attempting Gemini fallback...");
        response = await getGeminiResponse(apiMessages, CONSTANTS.AI_MODELS.CREATIVE);
      }
    } else if (modelConfig.provider === "gemini") {
      response = await getGeminiResponse(apiMessages, modelConfig);
      if (!response && ENV.GROQ_API_KEY) {
        logger.warn("Gemini primary request failed. Attempting Groq fallback...");
        response = await getGroqResponse(apiMessages, CONSTANTS.AI_MODELS.FAST);
      }
    } else {
      throw new ApiError(400, `Unknown AI provider: ${modelConfig.provider}`);
    }

    if (!response || typeof response !== "string" || response.trim().length === 0) {
      logger.error(`❌ All AI providers failed for model mode: ${modelMode}`);
      throw new ApiError(
        503,
        `AI service is temporarily unavailable for ${modelConfig.name}. Please try again shortly or select a different model.`
      );
    }

    return response.trim();
  },

  // ⚡ Real-time SSE token streaming with safe pre-chunk cross-provider fallback
  streamAIResponse: async (
    messages,
    modelMode = "fast",
    { onChunk, signal, systemPrompt = null } = {}
  ) => {
    const modelConfig = resolveModelConfig(modelMode);
    const apiMessages = sanitizeConversation(messages, systemPrompt);
    const emit = typeof onChunk === "function" ? onChunk : () => {};

    logger.info(`Streaming with ${modelConfig.name} (${modelConfig.provider})`);

    let result;

    if (modelConfig.provider === "groq") {
      result = await streamGroqResponse(apiMessages, modelConfig, emit, signal);
      if (!result.text && !result.emitted && !result.aborted && ENV.GEMINI_API_KEY) {
        logger.warn("Groq stream failed before first token. Falling back to Gemini stream...");
        result = await streamGeminiResponse(
          apiMessages,
          CONSTANTS.AI_MODELS.CREATIVE,
          emit,
          signal
        );
      }
    } else if (modelConfig.provider === "gemini") {
      result = await streamGeminiResponse(apiMessages, modelConfig, emit, signal);
      if (!result.text && !result.emitted && !result.aborted && ENV.GROQ_API_KEY) {
        logger.warn("Gemini stream failed before first token. Falling back to Groq stream...");
        result = await streamGroqResponse(
          apiMessages,
          CONSTANTS.AI_MODELS.FAST,
          emit,
          signal
        );
      }
    } else {
      throw new ApiError(400, `Unknown AI provider: ${modelConfig.provider}`);
    }

    if (result?.aborted || signal?.aborted) {
      return { text: null, aborted: true };
    }

    if (!result?.text) {
      throw new ApiError(
        503,
        `AI service is temporarily unavailable for ${modelConfig.name}. Please try again shortly or select a different model.`
      );
    }

    return { text: result.text, aborted: false };
  },

  getAvailableModels: () => {
    const models = [];
    if (ENV.GROQ_API_KEY) {
      models.push(CONSTANTS.AI_MODELS.FAST);
      models.push(CONSTANTS.AI_MODELS.PRO);
    }
    if (ENV.GEMINI_API_KEY) models.push(CONSTANTS.AI_MODELS.CREATIVE);
    return models;
  },
};
