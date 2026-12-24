import { useState, useCallback, useEffect, useRef } from "react";
import { chatAPI } from "../api/chat.api";
import { useAuth } from "./useAuth";

export const useChat = () => {
  const { isGuest } = useAuth();
  const [threads, setThreads] = useState([]);
  const [currentThreadId, setCurrentThreadId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const abortControllerRef = useRef(null);
  const loadRequestIdRef = useRef(0);

  const abortInFlight = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    loadRequestIdRef.current += 1;
  }, []);

  // 🧹 Robust event listener for immediate session cleanup on logout / expiration
  useEffect(() => {
    const handleLogoutCleanup = () => {
      abortInFlight();
      setThreads([]);
      setMessages([]);
      setCurrentThreadId(null);
      setIsLoading(false);
      setError(null);
    };

    window.addEventListener("auth:logout", handleLogoutCleanup);
    window.addEventListener("auth:session_expired", handleLogoutCleanup);

    return () => {
      window.removeEventListener("auth:logout", handleLogoutCleanup);
      window.removeEventListener("auth:session_expired", handleLogoutCleanup);
    };
  }, [abortInFlight]);

  const fetchThreads = useCallback(async () => {
    if (isGuest) return;

    try {
      setError(null);
      const data = await chatAPI.getThreads();
      setThreads(data.threads || []);
    } catch (err) {
      setError(err.response?.data?.error || err.message || "Failed to load chats");
      console.error("Error fetching threads:", err);
    }
  }, [isGuest]);

  // 🔄 Handle guest vs logged-in state transitions cleanly
  useEffect(() => {
    abortInFlight();
    setMessages([]);
    setCurrentThreadId(null);
    setError(null);
    setIsLoading(false);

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
        const data = await chatAPI.getThread(threadId);
        // Ignore stale responses if the user switched threads rapidly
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

  // 💬 Send message with optimistic update, abort controller, & error rollback notice
  const sendMessage = useCallback(
    async (message, modelMode = "fast") => {
      if (!message || !message.trim()) return null;

      abortInFlight();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        setError(null);
        setIsLoading(true);

        const trimmedMsg = message.trim();
        const userMsg = {
          role: "user",
          content: trimmedMsg,
          timestamp: new Date().toISOString(),
        };

        // Optimistically add user message to conversation
        setMessages((prev) => [...prev, userMsg]);

        const data = await chatAPI.sendMessage(
          trimmedMsg,
          modelMode,
          currentThreadId,
          isGuest,
          controller.signal
        );

        if (controller.signal.aborted) {
          return null;
        }

        if (data.success && data.message) {
          setMessages((prev) => [...prev, data.message]);

          if (!isGuest && data.threadId) {
            if (currentThreadId !== data.threadId) {
              setCurrentThreadId(data.threadId);
            }
            await fetchThreads();
          }
        }

        return data;
      } catch (err) {
        if (
          controller.signal.aborted ||
          err.name === "CanceledError" ||
          err.code === "ERR_CANCELED"
        ) {
          return null;
        }

        const friendlyError =
          err.response?.data?.error || err.message || "Failed to send message";
        setError(friendlyError);
        // Remove the failed optimistic user message so state stays truthful
        setMessages((prev) => prev.slice(0, -1));
        console.error("Error sending message:", friendlyError);
        throw err;
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    },
    [currentThreadId, isGuest, fetchThreads, abortInFlight]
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
    setError(null);
  }, [abortInFlight]);

  const clearChat = useCallback(() => {
    abortInFlight();
    setThreads([]);
    setMessages([]);
    setCurrentThreadId(null);
    setIsLoading(false);
    setError(null);
  }, [abortInFlight]);

  return {
    threads,
    currentThreadId,
    messages,
    isLoading,
    error,
    setError,
    fetchThreads,
    loadThread,
    createThread,
    sendMessage,
    deleteThread,
    setMessages,
    setCurrentThreadId,
    resetChat,
    clearChat,
  };
};
