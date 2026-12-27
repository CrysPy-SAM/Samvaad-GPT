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

// Safely validate and extract clickable web citations from Groq browser_search tool output
export const extractWebSources = (executedTools) => {
  if (!Array.isArray(executedTools) || executedTools.length === 0) return [];

  const seen = new Set();
  const sources = [];

  const pushSource = (rawTitle, rawUrl) => {
    if (typeof rawUrl !== "string") return;
    const trimmedUrl = rawUrl.trim();
    let parsed;
    try {
      parsed = new URL(trimmedUrl);
    } catch {
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
    if (seen.has(parsed.href)) return;
    seen.add(parsed.href);

    const safeTitle =
      typeof rawTitle === "string" && rawTitle.trim().length > 0
        ? rawTitle.replace(/[\r\n]+/g, " ").trim().slice(0, 120)
        : parsed.hostname.replace(/^www\./, "");

    sources.push({ title: safeTitle, url: parsed.href });
  };

  for (const tool of executedTools) {
    if (!tool || typeof tool !== "object") continue;

    // Shape 1: tool.search_results as array or object with .results
    const sr = tool.search_results;
    const resultList = Array.isArray(sr)
      ? sr
      : Array.isArray(sr?.results)
      ? sr.results
      : Array.isArray(tool.results)
      ? tool.results
      : [];

    for (const item of resultList) {
      if (item && typeof item === "object") {
        pushSource(item.title || item.name, item.url || item.link);
      }
      if (sources.length >= 8) return sources;
    }

    // Shape 2: tool.output JSON string containing results
    if (typeof tool.output === "string" && tool.output.length < 50000) {
      try {
        const parsedOut = JSON.parse(tool.output);
        const outList = Array.isArray(parsedOut?.results)
          ? parsedOut.results
          : Array.isArray(parsedOut)
          ? parsedOut
          : [];
        for (const item of outList) {
          if (item && typeof item === "object") {
            pushSource(item.title || item.name, item.url || item.link);
          }
          if (sources.length >= 8) return sources;
        }
      } catch {
        // non-JSON output, safely ignore
      }
    }
  }

  return sources;
};

export const applyPersona = (basePrompt, persona) => {
  const safeKey =
    typeof persona === "string" &&
    Object.prototype.hasOwnProperty.call(CONSTANTS.PERSONA_PROMPTS, persona)
      ? persona
      : "default";
  const personaInstruction = CONSTANTS.PERSONA_PROMPTS[safeKey];
  if (!personaInstruction) return basePrompt;
  return `${basePrompt}\n\n### Active Persona Style:\n${personaInstruction}`;
};

// Shared SSE line parser for both Groq (OpenAI format) and Gemini (?alt=sse)
const consumeSSEStream = async (response, extractPayload, onChunk, onMetaTool, signal) => {
  if (!response.body) {
    throw new Error("Upstream response has no readable body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let fullText = "";

  const handleParsed = (parsed) => {
    const { text, executedTools } = extractPayload(parsed);
    if (Array.isArray(executedTools) && executedTools.length > 0 && onMetaTool) {
      onMetaTool(executedTools);
    }
    if (text && typeof text === "string") {
      fullText += text;
      if (onChunk) onChunk(text);
    }
  };

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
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

        handleParsed(parsed);
      }
    }

    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
      const payload = tail.slice(5).trim();
      if (payload && payload !== "[DONE]") {
        try {
          handleParsed(JSON.parse(payload));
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

// ⚡ GROQ API (Buffered, optional built-in browser_search)
const getGroqResponse = async (messages, config, { webSearch = false } = {}) => {
  if (!ENV.GROQ_API_KEY) {
    logger.warn("⚠️ Groq API key not configured");
    return null;
  }

  const effectiveConfig = webSearch ? CONSTANTS.AI_MODELS.PRO : config;
  const body = {
    model: effectiveConfig.model || CONSTANTS.AI_MODELS.FAST.model,
    messages,
    temperature: effectiveConfig.temperature,
    max_tokens: effectiveConfig.maxTokens,
    top_p: effectiveConfig.topP,
    ...(webSearch
      ? { tools: [{ type: "browser_search" }], tool_choice: "auto" }
      : {}),
  };

  try {
    let response = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ENV.GROQ_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(webSearch ? 40000 : 25000),
      }
    );

    // Graceful retry without browser_search if upstream rejects the tool param
    if (webSearch && response.status === 400) {
      logger.warn("⚠️ Groq rejected browser_search tool param; retrying without web search");
      const fallbackBody = { ...body };
      delete fallbackBody.tools;
      delete fallbackBody.tool_choice;
      response = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ENV.GROQ_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(fallbackBody),
          signal: AbortSignal.timeout(25000),
        }
      );
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const errMsg = data?.error?.message || `HTTP ${response.status}`;
      logger.error("❌ Groq API Error:", errMsg);
      return null;
    }

    const message = data?.choices?.[0]?.message;
    const content = message?.content;
    if (!content || typeof content !== "string" || content.trim().length === 0) {
      logger.warn("⚠️ Groq returned empty or non-string content");
      return null;
    }

    const webSources = webSearch ? extractWebSources(message?.executed_tools) : [];
    logger.success("✅ Groq Response received, length:", content.trim().length);
    return { text: content.trim(), webSources };
  } catch (err) {
    logger.error("❌ Groq Request Error:", err.message);
    return null;
  }
};

// ⚡ GROQ API (Real-Time SSE Streaming, optional built-in browser_search)
const streamGroqResponse = async (
  messages,
  config,
  onChunk,
  externalSignal,
  { webSearch = false } = {}
) => {
  if (!ENV.GROQ_API_KEY) {
    logger.warn("⚠️ Groq API key not configured");
    return { text: null, emitted: false, webSources: [] };
  }

  const effectiveConfig = webSearch ? CONSTANTS.AI_MODELS.PRO : config;
  const { signal, cleanup } = createLinkedSignal(externalSignal, 60000);
  let emitted = false;
  const collectedTools = [];

  const body = {
    model: effectiveConfig.model || CONSTANTS.AI_MODELS.FAST.model,
    messages,
    temperature: effectiveConfig.temperature,
    max_tokens: effectiveConfig.maxTokens,
    top_p: effectiveConfig.topP,
    stream: true,
    ...(webSearch
      ? { tools: [{ type: "browser_search" }], tool_choice: "auto" }
      : {}),
  };

  try {
    let response = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ENV.GROQ_API_KEY}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(body),
        signal,
      }
    );

    if (webSearch && response.status === 400) {
      logger.warn("⚠️ Groq stream rejected browser_search tool; retrying without web search");
      const fallbackBody = { ...body };
      delete fallbackBody.tools;
      delete fallbackBody.tool_choice;
      response = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ENV.GROQ_API_KEY}`,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify(fallbackBody),
          signal,
        }
      );
    }

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const errMsg = errData?.error?.message || `HTTP ${response.status}`;
      logger.error("❌ Groq Stream Error:", errMsg);
      return { text: null, emitted: false, webSources: [] };
    }

    const text = await consumeSSEStream(
      response,
      (data) => {
        const delta = data?.choices?.[0]?.delta;
        const msg = data?.choices?.[0]?.message;
        return {
          text: delta?.content || "",
          executedTools: delta?.executed_tools || msg?.executed_tools || null,
        };
      },
      (chunk) => {
        emitted = true;
        onChunk(chunk);
      },
      (tools) => {
        collectedTools.push(...tools);
      },
      signal
    );

    if (!text || text.trim().length === 0) {
      return { text: null, emitted, webSources: extractWebSources(collectedTools) };
    }

    const webSources = webSearch ? extractWebSources(collectedTools) : [];
    logger.success("✅ Groq Stream complete, length:", text.trim().length);
    return { text: text.trim(), emitted, webSources };
  } catch (err) {
    if (externalSignal?.aborted) {
      return { text: null, emitted, aborted: true, webSources: [] };
    }
    logger.error("❌ Groq Stream Request Error:", err.message);
    return { text: null, emitted, webSources: [] };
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
        if (!Array.isArray(parts)) return { text: "" };
        return {
          text: parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join(""),
        };
      },
      (chunk) => {
        emitted = true;
        onChunk(chunk);
      },
      null,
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
  extractWebSources,
  applyPersona,

  // Lightweight 3–5 word smart chat title generator (never throws; returns null on failure)
  generateChatTitle: async (firstUserMessage) => {
    if (!ENV.GROQ_API_KEY || typeof firstUserMessage !== "string") return null;
    const clean = firstUserMessage.trim().slice(0, 300);
    if (!clean) return null;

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
            model: CONSTANTS.AI_MODELS.FAST.model,
            messages: [
              {
                role: "system",
                content:
                  "Generate a concise 3 to 5 word title summarizing the user's message. Output ONLY the plain title with no quotes, markdown, or trailing punctuation.",
              },
              { role: "user", content: clean },
            ],
            temperature: 0.3,
            max_tokens: 20,
          }),
          signal: AbortSignal.timeout(6000),
        }
      );

      if (!response.ok) return null;
      const data = await response.json().catch(() => ({}));
      const rawTitle = data?.choices?.[0]?.message?.content;
      if (typeof rawTitle !== "string") return null;

      const sanitized = rawTitle
        .replace(/[`"*#_]/g, "")
        .replace(/[\r\n]+/g, " ")
        .trim()
        .slice(0, 60);

      return sanitized.length >= 2 ? sanitized : null;
    } catch {
      return null;
    }
  },

  getAIResponse: async (
    messages,
    modelMode = "fast",
    systemPrompt = null,
    { webSearch = false, persona = "default" } = {}
  ) => {
    const modelConfig = resolveModelConfig(modelMode);
    const effectiveSystem = applyPersona(systemPrompt || DEFAULT_SYSTEM_PROMPT, persona);
    const apiMessages = sanitizeConversation(messages, effectiveSystem);

    logger.info(
      `Using ${webSearch ? "Web Search (GPT OSS 120B)" : modelConfig.name} (${
        webSearch ? "groq" : modelConfig.provider
      })`
    );

    let response = null;
    let webSources = [];

    if (webSearch || modelConfig.provider === "groq") {
      const groqRes = await getGroqResponse(apiMessages, modelConfig, { webSearch });
      if (groqRes) {
        response = typeof groqRes === "string" ? groqRes : groqRes.text;
        webSources = groqRes.webSources || [];
      }
      if (!response && ENV.GEMINI_API_KEY) {
        logger.warn("Groq primary request failed. Attempting Gemini fallback...");
        response = await getGeminiResponse(apiMessages, CONSTANTS.AI_MODELS.CREATIVE);
      }
    } else if (modelConfig.provider === "gemini") {
      response = await getGeminiResponse(apiMessages, modelConfig);
      if (!response && ENV.GROQ_API_KEY) {
        logger.warn("Gemini primary request failed. Attempting Groq fallback...");
        const groqRes = await getGroqResponse(apiMessages, CONSTANTS.AI_MODELS.FAST);
        response = groqRes ? (typeof groqRes === "string" ? groqRes : groqRes.text) : null;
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

    // Preserve string return type when caller doesn't request webSearch metadata
    if (webSearch) {
      return { text: response.trim(), webSources };
    }
    return response.trim();
  },

  // ⚡ Real-time SSE token streaming with safe pre-chunk cross-provider fallback
  streamAIResponse: async (
    messages,
    modelMode = "fast",
    { onChunk, signal, systemPrompt = null, webSearch = false, persona = "default" } = {}
  ) => {
    const modelConfig = resolveModelConfig(modelMode);
    const effectiveSystem = applyPersona(systemPrompt || DEFAULT_SYSTEM_PROMPT, persona);
    const apiMessages = sanitizeConversation(messages, effectiveSystem);
    const emit = typeof onChunk === "function" ? onChunk : () => {};

    logger.info(
      `Streaming with ${webSearch ? "Web Search (GPT OSS 120B)" : modelConfig.name} (${
        webSearch ? "groq" : modelConfig.provider
      })`
    );

    let result;

    if (webSearch || modelConfig.provider === "groq") {
      result = await streamGroqResponse(apiMessages, modelConfig, emit, signal, {
        webSearch,
      });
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
      return { text: null, aborted: true, webSources: [] };
    }

    if (!result?.text) {
      throw new ApiError(
        503,
        `AI service is temporarily unavailable for ${modelConfig.name}. Please try again shortly or select a different model.`
      );
    }

    return { text: result.text, aborted: false, webSources: result.webSources || [] };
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
