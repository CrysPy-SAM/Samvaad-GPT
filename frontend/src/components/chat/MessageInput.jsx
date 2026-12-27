import React, { useRef, useEffect, useState, useMemo } from "react";
import {
  ArrowUp,
  Paperclip,
  Loader2,
  Mic,
  MicOff,
  FileText,
  Sparkles,
  Code2,
  PenLine,
  Lightbulb,
  Languages,
  X,
  Shuffle,
  Square,
  Globe,
} from "lucide-react";

const PERSONA_OPTIONS = [
  { id: "default", label: "Default" },
  { id: "coder", label: "Coder" },
  { id: "hinglish", label: "Hinglish" },
  { id: "tutor", label: "Tutor" },
  { id: "concise", label: "Concise" },
];
import { useTheme } from "../../hooks/useTheme";

const SpeechRecognition =
  typeof window !== "undefined" &&
  (window.SpeechRecognition || window.webkitSpeechRecognition || null);

// 🌟 Curated dynamic rotating placeholder prompts (goodies)
const PLACEHOLDER_PROMPTS = [
  "Message Samvaad-GPT...",
  "Ask anything or attach a PDF / image... 📎",
  "Write a Python script to automate tasks... 🐍",
  "Explain quantum computing in simple terms... ⚛️",
  "Debug this React component or SQL query... 💻",
  "Draft a professional follow-up email... ✉️",
  "Summarize key takeaways from my document... 📑",
  "Brainstorm creative startup & product ideas... 🚀",
  "Translate English to हिन्दी or any language... 🌐",
  "Design a modern REST API in Node.js... 🛠️",
  "Help me prepare for an upcoming interview... 🎯",
];

// 🎲 Surprise Me Prompts for instant inspiration
const SURPRISE_PROMPTS = [
  "Write a complete Python script to organize files by extension.",
  "Explain how large language models (LLMs) work using a simple analogy.",
  "Draft a crisp, persuasive email proposing a new feature to my team.",
  "What are the top 5 performance optimization patterns in React?",
  "Help me prepare for a full-stack engineering behavioral interview.",
  "Create a step-by-step roadmap to master modern system design.",
  "Explain the difference between JWT and session cookies with pros & cons.",
  "Suggest 5 high-impact, real-world project ideas for a portfolio.",
  "नमस्ते! क्या आप मुझे मशीन लर्निंग की बुनियादी बातें समझा सकते हैं?",
];

// 💡 Quick starter goodie chips
const GOODIE_CHIPS = [
  {
    id: "surprise",
    label: "Surprise me",
    icon: Sparkles,
    gradient: "from-amber-500/20 to-orange-500/20 text-amber-500 dark:text-amber-400 border-amber-500/30",
    action: "random",
  },
  {
    id: "code",
    label: "Code",
    icon: Code2,
    gradient: "from-cyan-500/20 to-blue-500/20 text-cyan-600 dark:text-cyan-400 border-cyan-500/30",
    prompt: "Write a clean, production-ready code snippet to ",
  },
  {
    id: "email",
    label: "Draft Email",
    icon: PenLine,
    gradient: "from-emerald-500/20 to-teal-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
    prompt: "Draft a clear, professional email regarding: ",
  },
  {
    id: "explain",
    label: "Explain",
    icon: Lightbulb,
    gradient: "from-purple-500/20 to-indigo-500/20 text-purple-600 dark:text-purple-400 border-purple-500/30",
    prompt: "Explain this in simple terms with analogies: ",
  },
  {
    id: "summarize",
    label: "Summarize",
    icon: FileText,
    gradient: "from-rose-500/20 to-pink-500/20 text-rose-600 dark:text-rose-400 border-rose-500/30",
    prompt: "Summarize the key points and actionable takeaways from: ",
  },
  {
    id: "hindi",
    label: "हिन्दी",
    icon: Languages,
    gradient: "from-orange-500/20 to-amber-500/20 text-orange-600 dark:text-orange-400 border-orange-500/30",
    prompt: "नमस्ते! क्या आप मुझे समझा सकते हैं कि ",
  },
];

export const MessageInput = ({
  value,
  onChange,
  onSend,
  onFileSelect,
  onStop,
  disabled,
  isLoading,
  isStreaming = false,
  isAnalyzing,
  webSearch = false,
  onToggleWebSearch,
  persona = "default",
  onPersonaChange,
  placeholder = "Message Samvaad-GPT...",
}) => {
  const { darkMode } = useTheme();
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const recognitionRef = useRef(null);
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");

  // Stop active voice recognition cleanly on unmount
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  // 🎭 Dynamic Animated Typewriter Placeholder State
  const [promptIndex, setPromptIndex] = useState(0);
  const [displayedPlaceholder, setDisplayedPlaceholder] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  // Check if locked/custom (e.g. login required)
  const isCustomOrLocked = disabled || (placeholder && placeholder.toLowerCase().includes("login"));

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 180) + "px";
    }
  }, [value]);

  // Dynamic Typewriter Effect for Placeholder Goodies
  useEffect(() => {
    if (isCustomOrLocked) {
      setDisplayedPlaceholder(placeholder);
      return;
    }

    if (value && value.length > 0) {
      // User is currently typing, pause ticker
      return;
    }

    const currentFullText = PLACEHOLDER_PROMPTS[promptIndex % PLACEHOLDER_PROMPTS.length];
    let timer;

    if (!isDeleting) {
      if (displayedPlaceholder.length < currentFullText.length) {
        timer = setTimeout(() => {
          setDisplayedPlaceholder(currentFullText.slice(0, displayedPlaceholder.length + 1));
        }, 45);
      } else {
        // Pause at full text
        timer = setTimeout(() => {
          setIsDeleting(true);
        }, 2500);
      }
    } else {
      if (displayedPlaceholder.length > 0) {
        timer = setTimeout(() => {
          setDisplayedPlaceholder(currentFullText.slice(0, displayedPlaceholder.length - 1));
        }, 22);
      } else {
        setIsDeleting(false);
        setPromptIndex((prev) => (prev + 1) % PLACEHOLDER_PROMPTS.length);
      }
    }

    return () => clearTimeout(timer);
  }, [displayedPlaceholder, isDeleting, promptIndex, isCustomOrLocked, placeholder, value]);

  // Click handler to instantly use current suggestion from placeholder
  const handleUseCurrentSuggestion = () => {
    if (isCustomOrLocked) return;
    const currentFullText = PLACEHOLDER_PROMPTS[promptIndex % PLACEHOLDER_PROMPTS.length];
    // Clean trailing emojis for smooth continuation
    const cleanPrompt = currentFullText.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\u2600-\u27BF]|\.\.\./g, "").trim() + " ";
    onChange(cleanPrompt);
    if (textareaRef.current) {
      textareaRef.current.focus();
    }
  };

  // Quick Chip Click Handler
  const handleGoodieChipClick = (chip) => {
    if (disabled || isLoading || isAnalyzing) return;

    if (chip.action === "random") {
      const randomIndex = Math.floor(Math.random() * SURPRISE_PROMPTS.length);
      onChange(SURPRISE_PROMPTS[randomIndex]);
    } else if (chip.prompt) {
      onChange(chip.prompt);
    }

    if (textareaRef.current) {
      setTimeout(() => {
        textareaRef.current?.focus();
      }, 50);
    }
  };

  // Start/stop speech recognition
  const handleVoiceInput = async () => {
    setVoiceError("");
    if (!SpeechRecognition) {
      setVoiceError("Speech Recognition is not supported in this browser. Try Chrome.");
      return;
    }

    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch (e) {
        console.warn("Error stopping recognition:", e);
      }
      setIsListening(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Release the permission probe track immediately before SpeechRecognition opens it
      stream.getTracks().forEach((track) => track.stop());
    } catch {
      setVoiceError("Microphone permission denied. Please allow microphone access.");
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onerror = (ev) => {
      setIsListening(false);
      if (ev.error === "not-allowed" || ev.error === "security") {
        setVoiceError("Microphone access blocked. Please enable it in browser settings.");
      }
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognition.onresult = (event) => {
      try {
        const transcript = event.results[0][0].transcript;
        const newText = value ? `${value} ${transcript}` : transcript;
        onChange(newText);
      } catch (e) {
        console.error("Speech parsing error:", e);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch (e) {
      console.error("Recognition start failed:", e);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (value.trim() && !isLoading && !isAnalyzing && !disabled) {
        onSend();
      }
    }
  };

  const canSend = value.trim().length > 0 && !isLoading && !isAnalyzing && !disabled;

  return (
    <div className="relative w-full">
      {/* 🚀 Goodie Chips Bar (Visible when input is empty & ready) */}
      {!value && !isLoading && !isAnalyzing && !disabled && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 px-1 mb-2 select-none animate-fadeIn">
          <div className="flex items-center gap-1.5 min-w-max">
            {GOODIE_CHIPS.map((chip) => {
              const Icon = chip.icon;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => handleGoodieChipClick(chip)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border bg-gradient-to-r transition-all duration-200 cursor-pointer active:scale-95 shadow-2xs hover:shadow-sm ${chip.gradient} ${
                    darkMode
                      ? "hover:bg-white/10 hover:border-white/20"
                      : "hover:bg-gray-100 hover:border-gray-300"
                  }`}
                  title={chip.action === "random" ? "Roll a random prompt idea" : `Insert "${chip.label}" starter`}
                >
                  <Icon size={13} className="shrink-0" />
                  <span>{chip.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 🎙️ Voice Recording Active Wave Visualizer */}
      {isListening && (
        <div
          className={`mb-2.5 flex items-center justify-between px-3.5 py-2 rounded-2xl border text-xs shadow-xs animate-fadeIn ${
            darkMode
              ? "bg-red-950/40 border-red-800/50 text-red-300"
              : "bg-red-50 border-red-200 text-red-700"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1 h-3.5">
              <span className="w-1 bg-red-500 rounded-full animate-soundwave" style={{ animationDelay: "0ms" }} />
              <span className="w-1 bg-red-500 rounded-full animate-soundwave" style={{ animationDelay: "200ms" }} />
              <span className="w-1 bg-red-500 rounded-full animate-soundwave" style={{ animationDelay: "400ms" }} />
              <span className="w-1 bg-red-500 rounded-full animate-soundwave" style={{ animationDelay: "150ms" }} />
              <span className="w-1 bg-red-500 rounded-full animate-soundwave" style={{ animationDelay: "300ms" }} />
            </div>
            <span className="font-medium">Listening to your voice... Speak clearly</span>
          </div>
          <button
            type="button"
            onClick={handleVoiceInput}
            className="text-[11px] font-semibold underline hover:opacity-80 cursor-pointer"
          >
            Done
          </button>
        </div>
      )}

      {/* Non-blocking voice error banner */}
      {voiceError && (
        <div
          role="alert"
          className={`mb-2.5 flex items-center justify-between px-3.5 py-2 rounded-xl border text-xs ${
            darkMode
              ? "bg-amber-950/40 border-amber-700/50 text-amber-300"
              : "bg-amber-50 border-amber-200 text-amber-800"
          }`}
        >
          <span>{voiceError}</span>
          <button
            type="button"
            onClick={() => setVoiceError("")}
            className="ml-2 font-semibold cursor-pointer"
            aria-label="Dismiss voice error"
          >
            ✕
          </button>
        </div>
      )}

      {/* File analysis banner */}
      {isAnalyzing && (
        <div
          className={`mb-3 flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm shadow-sm animate-fadeIn ${
            darkMode
              ? "bg-gray-800/90 border-gray-700 text-blue-400"
              : "bg-blue-50 border-blue-200 text-blue-700"
          }`}
        >
          <Loader2 className="animate-spin text-blue-500" size={16} />
          <span className="font-medium">Analyzing file content with AI...</span>
        </div>
      )}

      {/* 🌐 Live Web Search & Persona Mode Toolbar */}
      {(onToggleWebSearch || onPersonaChange) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 mb-1.5 select-none">
          <div className="flex items-center gap-1.5 flex-wrap">
            {onToggleWebSearch && (
              <button
                type="button"
                onClick={onToggleWebSearch}
                disabled={disabled || isLoading || isStreaming}
                aria-pressed={webSearch}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all cursor-pointer disabled:opacity-50 ${
                  webSearch
                    ? "bg-blue-600/20 border-blue-500/50 text-blue-400 shadow-2xs"
                    : darkMode
                    ? "bg-white/5 border-white/10 text-gray-400 hover:text-gray-200 hover:bg-white/10"
                    : "bg-gray-100 border-gray-200 text-gray-600 hover:text-gray-900 hover:bg-gray-200"
                }`}
                title="Toggle live web search powered by Groq browser_search"
              >
                <Globe size={12} className={webSearch ? "text-blue-400" : ""} />
                <span>{webSearch ? "Web Search ON" : "Web Search"}</span>
              </button>
            )}

            {onPersonaChange && (
              <select
                value={persona}
                onChange={(e) => onPersonaChange(e.target.value)}
                disabled={disabled || isLoading || isStreaming}
                aria-label="Select AI persona"
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border outline-none cursor-pointer transition-colors disabled:opacity-50 ${
                  darkMode
                    ? "bg-white/5 border-white/10 text-gray-300 hover:bg-white/10"
                    : "bg-gray-100 border-gray-200 text-gray-700 hover:bg-gray-200"
                }`}
              >
                {PERSONA_OPTIONS.map((p) => (
                  <option
                    key={p.id}
                    value={p.id}
                    className={darkMode ? "bg-[#1f1f1f] text-white" : "bg-white text-gray-900"}
                  >
                    Mode: {p.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          {webSearch && (
            <span className="text-[10px] text-blue-400/90 hidden sm:inline">
              Uses GPT OSS 120B live browsing
            </span>
          )}
        </div>
      )}

      {/* ChatGPT Floating Input Box */}
      <div
        className={`flex items-end gap-1.5 sm:gap-2 px-3 py-2 sm:py-2.5 rounded-3xl border transition-all duration-200 shadow-md ${
          darkMode
            ? "bg-[#212121]/95 border-white/10 focus-within:border-emerald-500/50 focus-within:ring-2 focus-within:ring-emerald-500/20 shadow-black/20"
            : "bg-white border-gray-200 focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20 shadow-gray-200/50"
        }`}
      >
        {/* Hidden file input */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={(e) => {
            if (e.target.files?.[0]) {
              onFileSelect(e.target.files[0]);
              e.target.value = "";
            }
          }}
          className="hidden"
          accept=".pdf,.txt,.js,.json,.py,.jpg,.jpeg,.png,.md,.csv"
        />

        {/* Attachment Button */}
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isAnalyzing || isLoading || disabled}
          className={`p-2 rounded-full transition-colors shrink-0 ${
            darkMode
              ? "hover:bg-white/10 text-gray-400 hover:text-gray-200"
              : "hover:bg-gray-100 text-gray-500 hover:text-gray-800"
          } disabled:opacity-40 cursor-pointer`}
          title="Upload document or image (.pdf, .txt, .py, .js, .png, etc.)"
          aria-label="Upload document or image"
        >
          <Paperclip size={19} />
        </button>

        {/* Text Area with Dynamic Typewriter Placeholder */}
        <div className="relative flex-1 min-w-0 flex items-center">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={displayedPlaceholder}
            disabled={isLoading || isAnalyzing || disabled}
            maxLength={4000}
            className={`w-full bg-transparent border-0 outline-none resize-none py-1.5 px-1 sm:px-2 text-base sm:text-[15px] leading-relaxed max-h-44 ${
              darkMode
                ? "text-gray-100 placeholder-gray-500"
                : "text-gray-900 placeholder-gray-400"
            }`}
            rows={1}
            style={{ minHeight: "26px" }}
          />

          {/* ✨ Quick Fill Current Suggestion Button (Visible when empty) */}
          {!value && !disabled && !isLoading && displayedPlaceholder.length > 10 && (
            <button
              type="button"
              onClick={handleUseCurrentSuggestion}
              className={`hidden sm:flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium transition-all shrink-0 ${
                darkMode
                  ? "bg-white/5 hover:bg-emerald-500/20 text-emerald-400/80 hover:text-emerald-300 border border-white/5 hover:border-emerald-500/30"
                  : "bg-gray-100 hover:bg-emerald-50 text-emerald-600 hover:text-emerald-700 border border-gray-200/60 hover:border-emerald-300"
              } cursor-pointer active:scale-95`}
              title="Click to use this prompt suggestion"
            >
              <Sparkles size={11} className="text-emerald-500" />
              <span>Use idea</span>
            </button>
          )}
        </div>

        {/* ✖ Clear Button (Visible when user has typed text) */}
        {value.trim().length > 0 && !isLoading && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              if (textareaRef.current) {
                textareaRef.current.style.height = "auto";
                textareaRef.current.focus();
              }
            }}
            className={`p-1.5 rounded-full transition-colors shrink-0 ${
              darkMode
                ? "hover:bg-white/10 text-gray-400 hover:text-gray-200"
                : "hover:bg-gray-100 text-gray-400 hover:text-gray-700"
            } cursor-pointer`}
            title="Clear text"
            aria-label="Clear text"
          >
            <X size={17} />
          </button>
        )}

        {/* 🔢 Character Counter (Visible when typing) */}
        {value.length > 0 && (
          <span
            className={`hidden sm:inline-block text-[10px] font-mono px-1 py-0.5 rounded-sm select-none shrink-0 ${
              value.length > 3800
                ? "text-red-500 font-bold bg-red-500/10"
                : value.length > 3200
                ? "text-amber-500 font-medium bg-amber-500/10"
                : darkMode
                ? "text-gray-500"
                : "text-gray-400"
            }`}
            title={`${value.length} of 4,000 max characters`}
          >
            {value.length > 2500 ? `${value.length}/4000` : `${value.length}`}
          </span>
        )}

        {/* Speech-to-Text Button */}
        <button
          type="button"
          onClick={handleVoiceInput}
          disabled={isAnalyzing || isLoading || disabled}
          className={`p-2 rounded-full transition-all shrink-0 cursor-pointer ${
            isListening
              ? "bg-red-500 text-white shadow-md animate-pulse"
              : darkMode
              ? "hover:bg-white/10 text-gray-400 hover:text-gray-200"
              : "hover:bg-gray-100 text-gray-500 hover:text-gray-800"
          } disabled:opacity-40`}
          title={isListening ? "Listening... click to stop" : "Voice input"}
          aria-label="Voice input"
        >
          {isListening ? <MicOff size={19} /> : <Mic size={19} />}
        </button>

        {/* Send / Stop Generating Button */}
        {isLoading || isStreaming ? (
          <button
            type="button"
            onClick={onStop}
            className="w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 shrink-0 bg-red-600 hover:bg-red-500 text-white shadow-md cursor-pointer active:scale-95"
            title="Stop generating"
            aria-label="Stop generating"
          >
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onSend}
            disabled={!canSend}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 shrink-0 ${
              canSend
                ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-md cursor-pointer active:scale-95"
                : darkMode
                ? "bg-white/10 text-gray-500 cursor-not-allowed"
                : "bg-gray-200 text-gray-400 cursor-not-allowed"
            }`}
            title="Send message (Enter)"
            aria-label="Send message"
          >
            <ArrowUp size={19} strokeWidth={2.5} />
          </button>
        )}
      </div>
    </div>
  );
};
