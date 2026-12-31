import apiClient from "./client";
import { APP_CONFIG, STORAGE_KEYS } from "../utils/constants";

export const chatAPI = {
  getThreads: async (page = 1, limit = 20, search = "") => {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (typeof search === "string" && search.trim()) {
      params.set("q", search.trim());
    }
    const response = await apiClient.get(`/chat/threads?${params.toString()}`);
    return response.data;
  },

  getThread: async (threadId) => {
    const response = await apiClient.get(`/chat/thread/${threadId}`);
    return response.data;
  },

  createThread: async (title = "New Chat", modelMode = "fast") => {
    const response = await apiClient.post("/chat/thread", { title, modelMode });
    return response.data;
  },

  updateThread: async (threadId, title, modelMode, pinned = undefined) => {
    const body = {};
    if (title !== undefined && title !== null) body.title = title;
    if (modelMode !== undefined && modelMode !== null) body.modelMode = modelMode;
    if (typeof pinned === "boolean") body.pinned = pinned;
    const response = await apiClient.patch(`/chat/thread/${threadId}`, body);
    return response.data;
  },

  deleteThread: async (threadId) => {
    const response = await apiClient.delete(`/chat/thread/${threadId}`);
    return response.data;
  },

  sendMessage: async (
    message,
    modelMode = "fast",
    threadId = null,
    isGuest = true,
    signal = null,
    { webSearch = false, persona = "default" } = {}
  ) => {
    const response = await apiClient.post(
      "/chat/chat",
      {
        threadId,
        message,
        isGuest,
        modelMode,
        ...(webSearch ? { webSearch: true } : {}),
        ...(persona && persona !== "default" ? { persona } : {}),
      },
      { signal }
    );
    return response.data;
  },

  // ⚡ Real-time SSE streaming consumer using Fetch + ReadableStream
  streamMessage: async ({
    message,
    modelMode = "fast",
    threadId = null,
    isGuest = true,
    regenerate = false,
    editMessageIndex = null,
    webSearch = false,
    persona = "default",
    signal = null,
    onMeta,
    onToken,
    onDone,
  }) => {
    const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
    const headers = {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${APP_CONFIG.API_URL}/chat/stream`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        threadId,
        message,
        isGuest,
        modelMode,
        ...(regenerate ? { regenerate: true } : {}),
        ...(Number.isInteger(editMessageIndex) && editMessageIndex >= 0
          ? { editMessageIndex }
          : {}),
        ...(webSearch ? { webSearch: true } : {}),
        ...(persona && persona !== "default" ? { persona } : {}),
      }),
      signal,
    });

    if (!response.ok) {
      if (response.status === 401 && token) {
        localStorage.removeItem(STORAGE_KEYS.TOKEN);
        localStorage.removeItem(STORAGE_KEYS.USER);
        localStorage.removeItem(STORAGE_KEYS.GUEST_MESSAGES);
        localStorage.removeItem(STORAGE_KEYS.GUEST_COUNT);
        window.dispatchEvent(new Event("auth:session_expired"));
      }

      const errData = await response.json().catch(() => ({}));
      const err = new Error(errData?.error || `Request failed (${response.status})`);
      err.status = response.status;
      err.response = { status: response.status, data: errData };
      throw err;
    }

    if (!response.body) {
      throw new Error("Streaming is not supported by this browser.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let donePayload = null;

    const processEventBlock = (block) => {
      const lines = block.split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;

        let payload;
        try {
          payload = JSON.parse(jsonStr);
        } catch {
          continue;
        }

        if (payload.type === "meta" && onMeta) {
          onMeta(payload);
        } else if (payload.type === "token" && typeof payload.content === "string") {
          if (onToken) onToken(payload.content);
        } else if (payload.type === "done") {
          donePayload = payload;
          if (onDone) onDone(payload);
        } else if (payload.type === "error") {
          const err = new Error(payload.error || "Streaming failed");
          throw err;
        }
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? "";

        for (const eventBlock of events) {
          if (eventBlock.trim()) {
            processEventBlock(eventBlock);
          }
        }
      }

      if (buffer.trim()) {
        processEventBlock(buffer);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }

    return donePayload;
  },

  clearMessages: async (threadId) => {
    const response = await apiClient.delete(`/chat/thread/${threadId}/messages`);
    return response.data;
  },

  getAvailableModels: async () => {
    const response = await apiClient.get("/chat/models");
    return response.data;
  },

  updateModelPreference: async (modelMode) => {
    const response = await apiClient.patch("/chat/preferences/model", {
      modelMode,
    });
    return response.data;
  },
};
