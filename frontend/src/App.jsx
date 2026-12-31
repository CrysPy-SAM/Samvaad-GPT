import React, { useState, useEffect, useCallback } from "react";
import { Sidebar } from "./components/layout/Sidebar";
import { Header } from "./components/layout/Header";
import { ChatArea } from "./components/chat/ChatArea";
import { MessageInput } from "./components/chat/MessageInput";
import { LoginPopup } from "./components/auth/LoginPopup";
import { useAuth } from "./hooks/useAuth";
import { useChat } from "./hooks/useChat";
import { useLocalStorage } from "./hooks/useLocalStorage";
import { useTheme } from "./hooks/useTheme";
import { fileAPI } from "./api/file.api";
import { chatAPI } from "./api/chat.api";
import { APP_CONFIG, STORAGE_KEYS } from "./utils/constants";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_UPLOAD_EXTENSIONS = [
  ".pdf",
  ".txt",
  ".md",
  ".csv",
  ".js",
  ".json",
  ".py",
  ".jpg",
  ".jpeg",
  ".png",
];

const sanitizeDisplayFilename = (name) =>
  String(name || "file").replace(/[\r\n`*_<>]/g, "_").slice(0, 120);

function App() {
  const { isGuest, user, logout } = useAuth();
  const { darkMode, toggleTheme } = useTheme();

  const {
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
    sendMessage,
    stopGenerating,
    regenerateLastResponse,
    editAndResendMessage,
    deleteThread,
    setMessages,
    setCurrentThreadId,
    resetChat,
    clearChat,
  } = useChat();

  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false
  );
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [inputMessage, setInputMessage] = useState("");
  const [showLoginPopup, setShowLoginPopup] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  // Resize listener without stale closure or re-subscribing on sidebar toggle
  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (mobile) {
        setIsSidebarOpen(false);
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const [selectedModel, setSelectedModel] = useLocalStorage(
    STORAGE_KEYS.MODEL_MODE,
    "fast"
  );
  const [webSearch, setWebSearch] = useState(false);
  const [persona, setPersona] = useLocalStorage("samvaadPersona", "default");

  const [guestMessages, setGuestMessages, clearGuestMessages] = useLocalStorage(
    STORAGE_KEYS.GUEST_MESSAGES,
    []
  );
  const [guestChatCount, setGuestChatCount, clearGuestCount] = useLocalStorage(
    STORAGE_KEYS.GUEST_COUNT,
    0
  );

  // 🛡️ Strict Isolation: Guest chats NEVER leak into logged-in user account or vice-versa
  useEffect(() => {
    if (isGuest) {
      if (!user && !currentThreadId && guestMessages && guestMessages.length > 0) {
        setMessages(guestMessages);
      } else {
        setMessages([]);
      }
    } else {
      clearGuestMessages();
      clearGuestCount();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGuest, user]);

  // Keep guest storage in sync ONLY during genuine unauthenticated guest sessions
  useEffect(() => {
    if (isGuest && !user && !currentThreadId) {
      if (messages && messages.length > 0) {
        setGuestMessages(messages);
      } else {
        clearGuestMessages();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, isGuest, user, currentThreadId]);

  const handleClearGuestChat = useCallback(() => {
    setMessages([]);
    clearGuestMessages();
    clearGuestCount();
    setError(null);
  }, [setMessages, clearGuestMessages, clearGuestCount, setError]);

  // 🧹 Immediate cleanup listener on session termination / logout
  useEffect(() => {
    const handleLogoutEvent = () => {
      clearGuestMessages();
      clearGuestCount();
      clearChat();
      resetChat();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener("auth:logout", handleLogoutEvent);
    window.addEventListener("auth:session_expired", handleLogoutEvent);
    return () => {
      window.removeEventListener("auth:logout", handleLogoutEvent);
      window.removeEventListener("auth:session_expired", handleLogoutEvent);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ⚙️ Handle model change
  const handleModelChange = async (modelMode) => {
    setSelectedModel(modelMode);

    if (!isGuest) {
      try {
        await chatAPI.updateModelPreference(modelMode);
      } catch (err) {
        setError(err.response?.data?.error || "Failed to update model preference");
      }
    }

    if (currentThreadId && !isGuest) {
      try {
        await chatAPI.updateThread(currentThreadId, null, modelMode);
      } catch (err) {
        console.error("Failed to update thread model:", err);
      }
    }
  };

  // 💬 Send Message
  const handleSendMessage = async () => {
    const text = inputMessage.trim();
    if (!text || isLoading) return;

    if (isGuest && guestChatCount >= APP_CONFIG.GUEST_CHAT_LIMIT) {
      setShowLoginPopup(true);
      return;
    }

    setInputMessage("");
    setError(null);

    try {
      const data = await sendMessage(text, selectedModel, {
        webSearch,
        persona,
      });
      if (isGuest && data?.success) {
        const nextCount = (guestChatCount || 0) + 1;
        setGuestChatCount(nextCount);
        if (nextCount >= APP_CONFIG.GUEST_CHAT_LIMIT) {
          setTimeout(() => setShowLoginPopup(true), 1000);
        }
      }
    } catch (err) {
      // Restore draft input so user never loses what they typed
      setInputMessage(text);
      if (isGuest && err.response?.status === 429) {
        setShowLoginPopup(true);
      }
    }
  };

  // 📂 Handle file upload with client-side size & extension validation
  const handleFileUpload = async (file) => {
    if (!file) return;

    if (isGuest) {
      setShowLoginPopup(true);
      return;
    }

    const safeName = sanitizeDisplayFilename(file.name);
    const dotIndex = file.name.lastIndexOf(".");
    const ext = dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : "";

    if (!ALLOWED_UPLOAD_EXTENSIONS.includes(ext)) {
      setError(
        "Unsupported file type. Allowed: PDF, TXT, MD, CSV, JS, JSON, PY, JPG, PNG"
      );
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setError("File exceeds the maximum allowed size (10MB).");
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    try {
      const data = await fileAPI.analyzeFile(file, currentThreadId);

      // Append persisted user file-upload turn + AI analysis so follow-up Q&A works seamlessly
      const userUploadMsg = data.userMessage || {
        role: "user",
        content: `📎 Uploaded **${safeName}** for analysis.`,
        timestamp: new Date().toISOString(),
      };
      const fileMsg = data.assistantMessage || {
        role: "assistant",
        content: `📄 **File Analysis: ${safeName}**\n\n${data.analysis}`,
        timestamp: new Date().toISOString(),
        metadata: { model: data.extractionMethod },
      };

      setMessages((prev) => [...prev, userUploadMsg, fileMsg]);

      if (data.threadId) {
        if (currentThreadId !== data.threadId) {
          setCurrentThreadId(data.threadId);
        }
        await fetchThreads();
      }
    } catch (err) {
      const friendlyError =
        err.response?.data?.error || err.message || "Failed to analyze file";
      setError(friendlyError);
    } finally {
      setIsAnalyzing(false);
    }
  };

  // 🆕 Create / Reset to new chat
  const handleNewChat = () => {
    if (isGuest) {
      if (guestMessages && guestMessages.length > 0) {
        handleClearGuestChat();
      } else if (guestChatCount >= APP_CONFIG.GUEST_CHAT_LIMIT) {
        setShowLoginPopup(true);
      }
    } else {
      resetChat();
    }
    if (isMobile) {
      setIsSidebarOpen(false);
    }
  };

  // 🚪 Clean Logout with complete state, storage, and audio cleanup
  const handleLogout = async () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // safe ignore
      }
    }

    handleClearGuestChat();
    clearChat();
    resetChat();

    await logout();

    if (isMobile) {
      setIsSidebarOpen(false);
    }
  };

  // 📥 Export active conversation as Markdown (.md) or Plain Text (.txt)
  const handleExportChat = (format = "md") => {
    if (!messages || messages.length === 0) return;

    const activeThread = threads.find((t) => t.threadId === currentThreadId);
    const title = activeThread?.title || "Samvaad-GPT Chat";
    const safeFileBase = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50) || "samvaad-chat";

    let output = "";
    if (format === "md") {
      output = `# ${title}\n\n_Exported from Samvaad-GPT_\n\n---\n\n`;
      output += messages
        .map((m) => `### ${m.role === "user" ? "You" : "Samvaad-GPT"}\n\n${m.content || ""}\n`)
        .join("\n---\n\n");
    } else {
      output = `${title}\nExported from Samvaad-GPT\n${"=".repeat(40)}\n\n`;
      output += messages
        .map((m) => `[${m.role === "user" ? "You" : "Samvaad-GPT"}]\n${m.content || ""}\n`)
        .join("\n----------------------------------------\n\n");
    }

    const mime = format === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    const blob = new Blob([output], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${safeFileBase}.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className={`flex h-screen min-h-[100dvh] max-h-[100dvh] ${
        darkMode ? "bg-[#181818]" : "bg-gray-50"
      } overflow-hidden relative`}
    >
      {/* 📱 Mobile Backdrop Overlay */}
      {isMobile && isSidebarOpen && (
        <div
          onClick={() => setIsSidebarOpen(false)}
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-30 transition-opacity animate-fadeIn md:hidden"
          aria-label="Close sidebar"
        />
      )}

      {/* 🧭 Sidebar: Desktop collapsible flex column / Mobile fixed drawer */}
      <div
        className={`${
          isMobile
            ? `fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] transform transition-transform duration-300 ease-in-out shadow-2xl ${
                isSidebarOpen ? "translate-x-0" : "-translate-x-full"
              }`
            : `${isSidebarOpen ? "w-64" : "w-0"} transition-all duration-300 relative`
        } ${
          darkMode ? "bg-[#171717] border-white/10" : "bg-white border-gray-200"
        } border-r overflow-hidden flex flex-col shrink-0`}
      >
        <Sidebar
          threads={threads}
          currentThreadId={currentThreadId}
          onNewChat={handleNewChat}
          onSelectThread={(id) => {
            loadThread(id);
            if (isMobile) setIsSidebarOpen(false);
          }}
          onDeleteThread={deleteThread}
          onTogglePin={togglePinThread}
          onRenameThread={renameThread}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          guestChatCount={guestChatCount}
          onClearGuestChat={handleClearGuestChat}
          user={user}
          isGuest={isGuest}
          onClose={() => setIsSidebarOpen(false)}
          isMobile={isMobile}
        />
      </div>

      {/* 💬 Main Chat Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <Header
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
          onShowLogin={() => setShowLoginPopup(true)}
          selectedModel={selectedModel}
          onModelChange={handleModelChange}
          darkMode={darkMode}
          toggleTheme={toggleTheme}
          user={user}
          isGuest={isGuest}
          onLogout={handleLogout}
          canExport={messages.length > 0}
          onExportChat={handleExportChat}
        />

        <div className="flex-1 overflow-y-auto px-2.5 sm:px-4 py-3 sm:py-6">
          <ChatArea
            messages={messages}
            isLoading={isLoading}
            isStreaming={isStreaming}
            onSelectPrompt={(prompt) => setInputMessage(prompt)}
            onRegenerate={() => {
              regenerateLastResponse(selectedModel, { webSearch, persona }).catch(() => {});
            }}
            onEditMessage={(index, newText) => {
              editAndResendMessage(index, newText, selectedModel, { webSearch, persona }).catch(() => {});
            }}
          />
        </div>

        {/* Bottom Chat Input */}
        <div
          className={`${
            darkMode ? "bg-[#181818]/90 border-white/10" : "bg-white/90 border-gray-200"
          } border-t px-2.5 sm:px-6 py-2 sm:py-3.5 backdrop-blur-md`}
        >
          <div className="max-w-3xl mx-auto space-y-2 sm:space-y-3">
            {error && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs sm:text-sm bg-red-500/10 border border-red-500/30 text-red-400"
              >
                <span className="truncate">{error}</span>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="text-red-300 hover:text-white font-semibold shrink-0 cursor-pointer"
                  aria-label="Dismiss error"
                >
                  ✕
                </button>
              </div>
            )}

            <MessageInput
              value={inputMessage}
              onChange={setInputMessage}
              onSend={handleSendMessage}
              onFileSelect={handleFileUpload}
              onStop={stopGenerating}
              disabled={isGuest && guestChatCount >= APP_CONFIG.GUEST_CHAT_LIMIT}
              isLoading={isLoading}
              isStreaming={isStreaming}
              isAnalyzing={isAnalyzing}
              webSearch={webSearch}
              onToggleWebSearch={() => setWebSearch((prev) => !prev)}
              persona={persona}
              onPersonaChange={setPersona}
              placeholder={
                isGuest && guestChatCount >= APP_CONFIG.GUEST_CHAT_LIMIT
                  ? "Please login to continue..."
                  : "Message Samvaad-GPT..."
              }
            />
            <p
              className={`text-[11px] sm:text-xs text-center px-1 leading-normal ${
                darkMode ? "text-gray-500" : "text-gray-500"
              }`}
            >
              {isGuest && `Guest: ${guestChatCount}/${APP_CONFIG.GUEST_CHAT_LIMIT} messages • `}
              Samvaad-GPT can make mistakes — verify important info.
            </p>
          </div>
        </div>
      </div>

      {/* Login Popup */}
      {showLoginPopup && <LoginPopup onClose={() => setShowLoginPopup(false)} />}
    </div>
  );
}

export default App;
