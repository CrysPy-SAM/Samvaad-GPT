import { useState, useCallback, useEffect, useRef } from "react";
import { chatAPI } from "../api/chat.api";
import { useAuth } from "./useAuth";

export const useChat = () => {
  const { isGuest } = useAuth();
  const [threads, setThreads] = useState([]);
  const [currentThreadId, setCurrentThreadId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState(null);
  const abortControllerRef = useRef(null);
  const loadRequestIdRef = useRef(0);
  const searchQueryRef = useRef("");

  const abortInFlight = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    loadRequestIdRef.current += 1;
  }, []);

  // Stop the active generation immediately and finalize whatever partial text arrived
  const stopGenerating = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
    setIsLoading(false);
    setMessages((prev) =>
      prev.map((msg, idx) =>
        idx === prev.length - 1 && msg.isStreaming
          ? { ...msg, isStreaming: false }
          : msg
      )
    );
  }, []);

  // 🧹 Robust event listener for immediate session cleanup on logout / expiration
  useEffect(() => {
    const handleLogoutCleanup = () => {
      abortInFlight();
      setThreads([]);
      setMessages([]);
      setCurrentThreadId(null);
      setIsLoading(false);
      setIsStreaming(false);
      setSearchQuery("");
      searchQueryRef.current = "";
      setError(null);
    };

    window.addEventListener("auth:logout", handleLogoutCleanup);
    window.addEventListener("auth:session_expired", handleLogoutCleanup);

    return () => {
      window.removeEventListener("auth:logout", handleLogoutCleanup);
      window.removeEventListener("auth:session_expired", handleLogoutCleanup);
    };
  }, [abortInFlight]);

  const fetchThreads = useCallback(async (overrideQuery = undefined) => {
    if (isGuest) return;

    const queryToUse =
      typeof overrideQuery === "string" ? overrideQuery : searchQueryRef.current;

    try {
      setError(null);
      const data = await chatAPI.getThreads(1, 20, queryToUse);
      setThreads(data.threads || []);
    } catch (err) {
      setError(err.response?.data?.error || err.message || "Failed to load chats");
      console.error("Error fetching threads:", err);
    }
  }, [isGuest]);

  const handleSearchChange = useCallback(
    (value) => {
      setSearchQuery(value);
      searchQueryRef.current = value;
      if (!isGuest) {
        fetchThreads(value);
      }
    },
    [isGuest, fetchThreads]
  );

  const togglePinThread = useCallback(
    async (threadId, nextPinned) => {
      try {
        setError(null);
        await chatAPI.updateThread(threadId, undefined, undefined, Boolean(nextPinned));
        await fetchThreads();
      } catch (err) {
        setError(err.response?.data?.error || err.message || "Failed to update chat pin");
      }
    },
    [fetchThreads]
  );

  const renameThread = useCallback(
    async (threadId, nextTitle) => {
      const trimmed = typeof nextTitle === "string" ? nextTitle.trim() : "";
      if (!threadId || !trimmed) return;
      try {
        setError(null);
        await chatAPI.updateThread(threadId, trimmed);
        await fetchThreads();
      } catch (err) {
        setError(err.response?.data?.error || err.message || "Failed to rename chat");
      }
    },
    [fetchThreads]
  );

  // 🔄 Handle guest vs logged-in state transitions cleanly
  useEffect(() => {
    abortInFlight();
    setMessages([]);
    setCurrentThreadId(null);
    setError(null);
    setIsLoading(false);
    setIsStreaming(false);

    if (isGuest) {
      setThreads([]);
    } else {
      fetchThreads();
    }
  }, [isGuest, abortInFlight, fetchThreads]);

  const loadThread = useCallback(
    async (threadId) => {
      if (!threadId) return;
      abortInFlight();
      const reqId = loadRequestIdRef.current;

      try {
        setError(null);
        setIsLoading(true);
        setIsStreaming(false);
        const data = await chatAPI.getThread(threadId);
        if (loadRequestIdRef.current !== reqId) return;
        setCurrentThreadId(threadId);
        setMessages(data.messages || []);
      } catch (err) {
        if (loadRequestIdRef.current !== reqId) return;
        setError(err.response?.data?.error || err.message || "Failed to load thread");
        console.error("Error loading thread:", err);
      } finally {
        if (loadRequestIdRef.current === reqId) {
          setIsLoading(false);
        }
      }
    },
    [abortInFlight]
  );

  const createThread = useCallback(
    async (title = "New Chat", modelMode = "fast") => {
      try {
        setError(null);
        const data = await chatAPI.createThread(title, modelMode);
        setCurrentThreadId(data.threadId);
        setMessages([]);
        await fetchThreads();
        return data.threadId;
      } catch (err) {
        setError(err.response?.data?.error || err.message || "Failed to create thread");
        console.error("Error creating thread:", err);
        return null;
      }
    },
    [fetchThreads]
  );

  // Shared real-time streaming runner for sendMessage, regenerate, and edit-and-resend
  const runStream = useCallback(
    async ({
      message,
      modelMode,
      threadId,
      regenerate = false,
      editMessageIndex = null,
      webSearch = false,
      persona = "default",
    }) => {
      abortInFlight();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const isEdit = Number.isInteger(editMessageIndex) && editMessageIndex >= 0;
      const trimmedMsg = message.trim();
      const streamPlaceholder = {
        role: "assistant",
        content: "",
        timestamp: new Date().toISOString(),
        metadata: { model: webSearch ? "pro" : modelMode },
        isStreaming: true,
      };

      setError(null);
      setIsLoading(true);
      setIsStreaming(false);

      if (isEdit) {
        // Truncate UI messages from edited user turn onward and replace with edited message + fresh stream placeholder
        setMessages((prev) => [
          ...prev.slice(0, editMessageIndex),
          {
            role: "user",
            content: trimmedMsg,
            timestamp: new Date().toISOString(),
            metadata: { edited: true, editedAt: new Date().toISOString() },
          },
          streamPlaceholder,
        ]);
      } else if (regenerate) {
        // Replace trailing assistant bubble with fresh streaming placeholder
        setMessages((prev) => {
          const base =
            prev.length > 0 && prev[prev.length - 1].role === "assistant"
              ? prev.slice(0, -1)
              : prev;
          return [...base, streamPlaceholder];
        });
      } else {
        const userMsg = {
          role: "user",
          content: trimmedMsg,
          timestamp: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, userMsg, streamPlaceholder]);
      }

      let receivedAnyToken = false;
      let resolvedThreadId = threadId;

      try {
        const donePayload = await chatAPI.streamMessage({
          message: trimmedMsg,
          modelMode,
          threadId,
          isGuest,
          regenerate,
          editMessageIndex: !isGuest && isEdit ? editMessageIndex : null,
          webSearch,
          persona,
          signal: controller.signal,
          onMeta: (meta) => {
            if (!isGuest && meta.threadId) {
              resolvedThreadId = meta.threadId;
              setCurrentThreadId(meta.threadId);
            }
          },
          onToken: (token) => {
            if (controller.signal.aborted) return;
            if (!receivedAnyToken) {
              receivedAnyToken = true;
              setIsStreaming(true);
            }
            setMessages((prev) => {
              if (prev.length === 0) return prev;
              const next = [...prev];
              const last = next[next.length - 1];
              if (last.role === "assistant") {
                next[next.length - 1] = {
                  ...last,
                  content: last.content + token,
                  isStreaming: true,
                };
              }
              return next;
            });
          },
          onDone: (done) => {
            if (!isGuest && done.threadId) {
              resolvedThreadId = done.threadId;
              setCurrentThreadId(done.threadId);
            }
            setMessages((prev) => {
              if (prev.length === 0) return prev;
              const next = [...prev];
              const last = next[next.length - 1];
              if (last.role === "assistant") {
                const sources = done.sources || done.message?.metadata?.sources || [];
                const webSources = done.webSources || done.message?.metadata?.webSources || [];
                const mergedMetadata = {
                  ...(done.message?.metadata || { model: done.modelUsed || modelMode }),
                  ...(sources.length > 0 ? { sources } : {}),
                  ...(webSources.length > 0 ? { webSources } : {}),
                };
                next[next.length - 1] = {
                  ...last,
                  content: done.message?.content || last.content,
                  timestamp: done.message?.timestamp || last.timestamp,
                  metadata: mergedMetadata,
                  isStreaming: false,
                };
              }
              return next;
            });
          },
        });

        if (controller.signal.aborted) {
          return null;
        }

        if (!isGuest && (resolvedThreadId || donePayload?.threadId)) {
          await fetchThreads();
          // Pick up the fire-and-forget smart AI title for brand-new threads
          if (donePayload?.isNewThread) {
            setTimeout(() => {
              fetchThreads();
            }, 2200);
          }
        }

        return {
          success: true,
          ...(donePayload || {}),
          threadId: resolvedThreadId || donePayload?.threadId || null,
        };
      } catch (err) {
        if (
          controller.signal.aborted ||
          err.name === "AbortError" ||
          err.name === "CanceledError" ||
          err.code === "ERR_CANCELED"
        ) {
          return null;
        }

        const friendlyError =
          err.response?.data?.error || err.message || "Failed to send message";
        setError(friendlyError);

        // Roll back placeholder cleanly (and optimistic user message if no token arrived)
        setMessages((prev) => {
          if (!receivedAnyToken) {
            return regenerate ? prev.slice(0, -1) : prev.slice(0, -2);
          }
          return prev.map((msg, idx) =>
            idx === prev.length - 1 ? { ...msg, isStreaming: false } : msg
          );
        });

        throw err;
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (!controller.signal.aborted) {
          setIsStreaming(false);
          setIsLoading(false);
        }
      }
    },
    [isGuest, fetchThreads, abortInFlight]
  );

  // 💬 Send message using real-time SSE streaming
  const sendMessage = useCallback(
    async (message, modelMode = "fast", options = {}) => {
      if (!message || !message.trim()) return null;
      return runStream({
        message,
        modelMode,
        threadId: currentThreadId,
        regenerate: false,
        webSearch: Boolean(options.webSearch),
        persona: options.persona || "default",
      });
    },
    [runStream, currentThreadId]
  );

  // 🔄 Regenerate the latest assistant response without duplicating the user turn
  const regenerateLastResponse = useCallback(
    async (modelMode = "fast", options = {}) => {
      if (isLoading || isStreaming) return null;
      const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
      if (!lastUserMsg?.content) return null;

      return runStream({
        message: lastUserMsg.content,
        modelMode,
        threadId: currentThreadId,
        regenerate: !isGuest && Boolean(currentThreadId),
        webSearch: Boolean(options.webSearch),
        persona: options.persona || "default",
      });
    },
    [messages, isLoading, isStreaming, isGuest, currentThreadId, runStream]
  );

  // ✏️ Edit any user message in place, truncate downstream turns, and stream a fresh reply
  const editAndResendMessage = useCallback(
    async (index, newContent, modelMode = "fast", options = {}) => {
      if (isLoading || isStreaming) return null;
      if (!Number.isInteger(index) || index < 0 || index >= messages.length) return null;
      if (messages[index]?.role !== "user") return null;
      if (typeof newContent !== "string" || !newContent.trim()) return null;

      return runStream({
        message: newContent.trim(),
        modelMode,
        threadId: currentThreadId,
        editMessageIndex: index,
        webSearch: Boolean(options.webSearch),
        persona: options.persona || "default",
      });
    },
    [messages, isLoading, isStreaming, currentThreadId, runStream]
  );

  const deleteThread = useCallback(
    async (threadId) => {
      try {
        setError(null);
        await chatAPI.deleteThread(threadId);

        if (currentThreadId === threadId) {
          setCurrentThreadId(null);
          setMessages([]);
        }

        await fetchThreads();
      } catch (err) {
        setError(err.response?.data?.error || err.message || "Failed to delete thread");
        console.error("Error deleting thread:", err);
      }
    },
    [currentThreadId, fetchThreads]
  );

  const resetChat = useCallback(() => {
    abortInFlight();
    setCurrentThreadId(null);
    setMessages([]);
    setIsLoading(false);
    setIsStreaming(false);
    setError(null);
  }, [abortInFlight]);

  const clearChat = useCallback(() => {
    abortInFlight();
    setThreads([]);
    setMessages([]);
    setCurrentThreadId(null);
    setSearchQuery("");
    searchQueryRef.current = "";
    setIsLoading(false);
    setIsStreaming(false);
    setError(null);
  }, [abortInFlight]);

  return {
    threads,
    currentThreadId,
    messages,
    isLoading,
    isStreaming,
    searchQuery,
    error,
    setError,
    fetchThreads,
    handleSearchChange,
    togglePinThread,
    renameThread,
    loadThread,
    createThread,
    sendMessage,
    stopGenerating,
    regenerateLastResponse,
    editAndResendMessage,
    deleteThread,
    setMessages,
    setCurrentThreadId,
    resetChat,
    clearChat,
  };
};
