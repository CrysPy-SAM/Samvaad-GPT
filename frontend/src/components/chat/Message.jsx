import React, { useState, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Volume2, VolumeX, Copy, Check, Terminal, User, Sparkles, RotateCcw, Eye, Code2, FileText, Globe, Pencil } from "lucide-react";
import { useTheme } from "../../hooks/useTheme";
import { formatTime } from "../../utils/formatters";
import "katex/dist/katex.min.css";

// 💻 Professional ChatGPT-Style Code Block with Sandboxed Live Preview for HTML/SVG
const CodeBlock = ({ language, value, darkMode }) => {
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const handleCopy = () => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
  };

  const cleanLang = (language || "code").toLowerCase().trim();
  const isHtml = cleanLang === "html" || cleanLang === "htm";
  const isSvg = cleanLang === "svg";
  const canPreview = isHtml || isSvg;

  const previewDoc = isSvg
    ? `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#ffffff">${value}</body></html>`
    : value;

  return (
    <div className="my-4 rounded-xl overflow-hidden border border-gray-700/60 bg-[#1e1e1e] shadow-xl">
      {/* Code Block Header */}
      <div className="flex items-center justify-between px-3 sm:px-4 py-1.5 sm:py-2 bg-[#2d2d2d] text-gray-300 text-xs font-mono border-b border-gray-700/60 select-none">
        <span className="flex items-center gap-1.5 font-semibold text-gray-300 uppercase tracking-wider text-[11px]">
          <Terminal size={14} className="text-blue-400" />
          {cleanLang}
        </span>
        <div className="flex items-center gap-1.5">
          {canPreview && (
            <button
              type="button"
              onClick={() => setShowPreview((prev) => !prev)}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
                showPreview
                  ? "bg-emerald-600/20 text-emerald-400"
                  : "text-gray-300 hover:text-white hover:bg-gray-700/80"
              }`}
              title={showPreview ? "Show code" : "Open sandboxed live preview"}
            >
              {showPreview ? <Code2 size={13} /> : <Eye size={13} />}
              <span>{showPreview ? "Code" : "Preview"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-gray-300 hover:text-white hover:bg-gray-700/80 transition-all cursor-pointer"
            title="Copy code"
          >
            {copied ? (
              <>
                <Check size={14} className="text-emerald-400" />
                <span className="text-emerald-400 font-medium">Copied!</span>
              </>
            ) : (
              <>
                <Copy size={14} />
                <span>Copy code</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Sandboxed Live Preview or Code Body */}
      {showPreview && canPreview ? (
        <div className="bg-white">
          <iframe
            title={`${cleanLang} preview`}
            srcDoc={previewDoc}
            // Strict isolation: NO allow-same-origin, so untrusted preview cannot access app cookies/localStorage/DOM
            sandbox={isSvg ? "" : "allow-scripts"}
            className="w-full h-72 border-0 bg-white"
            referrerPolicy="no-referrer"
          />
        </div>
      ) : (
        <div className="overflow-x-auto text-[13px] sm:text-[13.5px] leading-relaxed">
          <SyntaxHighlighter
            style={oneDark}
            language={cleanLang === "code" || cleanLang === "text" ? "text" : cleanLang}
            PreTag="div"
            customStyle={{
              margin: 0,
              padding: "0.75rem 1rem",
              backgroundColor: "#1e1e1e",
              fontSize: "0.85rem",
              lineHeight: "1.65",
              fontFamily: "'Fira Code', 'Consolas', 'Monaco', 'Courier New', monospace",
            }}
            wrapLongLines={false}
          >
            {value}
          </SyntaxHighlighter>
        </div>
      )}
    </div>
  );
};

export const Message = ({
  message = {},
  isUser = false,
  isLatest = false,
  onRegenerate = null,
  onEdit = null,
}) => {
  const { darkMode } = useTheme();
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState("");
  const content = message?.content || "";
  const timestamp = message?.timestamp;
  const modelUsed = message?.metadata?.model;
  const isEdited = Boolean(message?.metadata?.edited);
  const sources = Array.isArray(message?.metadata?.sources)
    ? message.metadata.sources
    : [];
  const webSources = Array.isArray(message?.metadata?.webSources)
    ? message.metadata.webSources.filter((src) => {
        try {
          const parsed = new URL(src?.url || "");
          return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch {
          return false;
        }
      })
    : [];
  const isStreaming = Boolean(message?.isStreaming);
  const typingDone = !isStreaming;

  // 🧹 Cancel speech synthesis if message unmounts or content changes
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [content]);

  // 🔊 Text-to-speech
  const speak = (text) => {
    if (!("speechSynthesis" in window)) return;
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }
    const cleanText = text.replace(/```[\s\S]*?```/g, "Code block omitted.");
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.lang = "en-US";
    utter.rate = 1;
    utter.pitch = 1;
    utter.onstart = () => setIsSpeaking(true);
    utter.onend = () => setIsSpeaking(false);
    utter.onerror = () => setIsSpeaking(false);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  };

  // 📋 Copy entire message
  const handleCopyMessage = (text) => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
  };

  return (
    <div
      className={`w-full py-2 animate-fadeIn flex flex-col ${
        isUser ? "items-end" : "items-start"
      }`}
    >
      <div
        className={`flex gap-2.5 sm:gap-3.5 max-w-full ${
          isUser
            ? "flex-row-reverse max-w-[92%] sm:max-w-[85%] md:max-w-[75%]"
            : "flex-row w-full"
        }`}
      >
        {/* Avatar */}
        <div className="shrink-0 mt-0.5">
          {isUser ? (
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-medium text-xs shadow-md ${
                darkMode
                  ? "bg-gradient-to-tr from-gray-700 to-gray-600 text-gray-200"
                  : "bg-gradient-to-tr from-gray-300 to-gray-200 text-gray-700"
              }`}
            >
              <User size={15} />
            </div>
          ) : (
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center bg-gradient-to-tr from-emerald-600 via-teal-500 to-cyan-500 text-white shadow-md font-bold">
              <Sparkles size={15} />
            </div>
          )}
        </div>

        {/* Message Content Container */}
        <div className={`min-w-0 flex-1 ${isUser ? "flex justify-end" : ""}`}>
          {isUser ? (
            /* User Message Bubble with Inline Edit & Resend */
            isEditing ? (
              <div
                className={`w-full min-w-[240px] sm:min-w-[360px] p-3 rounded-2xl border shadow-md ${
                  darkMode
                    ? "bg-[#262626] border-emerald-500/50 text-gray-100"
                    : "bg-white border-emerald-500 text-gray-900"
                }`}
              >
                <textarea
                  value={draftContent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      const trimmed = draftContent.trim();
                      if (trimmed) {
                        setIsEditing(false);
                        onEdit(trimmed);
                      }
                    } else if (e.key === "Escape") {
                      setIsEditing(false);
                    }
                  }}
                  maxLength={4000}
                  rows={3}
                  autoFocus
                  aria-label="Edit message"
                  className={`w-full bg-transparent outline-none resize-none text-sm leading-relaxed ${
                    darkMode ? "text-gray-100" : "text-gray-900"
                  }`}
                />
                <div className="flex items-center justify-end gap-2 mt-2">
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                      darkMode
                        ? "bg-white/10 hover:bg-white/15 text-gray-300"
                        : "bg-gray-100 hover:bg-gray-200 text-gray-700"
                    }`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = draftContent.trim();
                      if (trimmed) {
                        setIsEditing(false);
                        onEdit(trimmed);
                      }
                    }}
                    disabled={!draftContent.trim()}
                    className="px-3 py-1 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    Save & Send
                  </button>
                </div>
              </div>
            ) : (
              <div className="group flex flex-col items-end gap-1 max-w-full">
                <div
                  className={`px-3.5 sm:px-5 py-2 sm:py-3 rounded-2xl sm:rounded-3xl text-sm sm:text-[15px] leading-relaxed whitespace-pre-wrap break-words shadow-sm ${
                    darkMode
                      ? "bg-[#2f2f2f] text-gray-100"
                      : "bg-blue-600 text-white"
                  }`}
                >
                  {content}
                </div>
                <div className="flex items-center gap-2 px-1">
                  {isEdited && (
                    <span className="text-[10px] text-gray-500 italic">edited</span>
                  )}
                  {typeof onEdit === "function" && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftContent(content);
                        setIsEditing(true);
                      }}
                      className={`inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded transition-all cursor-pointer opacity-70 sm:opacity-0 sm:group-hover:opacity-100 ${
                        darkMode
                          ? "text-gray-400 hover:text-emerald-400 hover:bg-white/5"
                          : "text-gray-500 hover:text-emerald-600 hover:bg-gray-100"
                      }`}
                      title="Edit and resend message"
                      aria-label="Edit and resend message"
                    >
                      <Pencil size={11} />
                      <span>Edit</span>
                    </button>
                  )}
                </div>
              </div>
            )
          ) : (
            /* Assistant Message Layout (Full reading width, ChatGPT typography) */
            <div
              className={`text-sm sm:text-[15px] leading-6 sm:leading-7 break-words ${
                darkMode ? "text-gray-100" : "text-gray-800"
              }`}
            >
              <div className="prose prose-base max-w-none dark:prose-invert">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm, remarkMath]}
                  rehypePlugins={[rehypeKatex]}
                  components={{
                    // Prevent <pre> wrapper conflict with custom CodeBlock
                    pre({ children }) {
                      return <>{children}</>;
                    },

                    // Intelligent Code Detection
                    code({ node, inline, className, children, ...props }) {
                      const match = /language-(\w+)/.exec(className || "");
                      const rawContent = String(children).replace(/\n$/, "");

                      if (!inline && (match || rawContent.includes("\n"))) {
                        return (
                          <CodeBlock
                            language={match ? match[1] : "code"}
                            value={rawContent}
                            darkMode={darkMode}
                          />
                        );
                      }

                      // Inline Code
                      return (
                        <code
                          className={`px-1.5 py-0.5 rounded text-[12px] sm:text-[13px] font-mono font-medium ${
                            darkMode
                              ? "bg-gray-800 text-pink-400 border border-gray-700/60"
                              : "bg-gray-100 text-pink-600 border border-gray-200"
                          }`}
                          {...props}
                        >
                          {rawContent}
                        </code>
                      );
                    },

                    // Paragraphs
                    p({ children }) {
                      return <p className="my-2 sm:my-2.5 leading-6 sm:leading-7">{children}</p>;
                    },

                    // Headings
                    h1({ children }) {
                      return (
                        <h1 className="text-xl sm:text-2xl font-bold mt-4 sm:mt-6 mb-2 sm:mb-3 tracking-tight">
                          {children}
                        </h1>
                      );
                    },
                    h2({ children }) {
                      return (
                        <h2 className="text-lg sm:text-xl font-bold mt-3.5 sm:mt-5 mb-2 sm:mb-2.5 tracking-tight">
                          {children}
                        </h2>
                      );
                    },
                    h3({ children }) {
                      return (
                        <h3 className="text-base sm:text-lg font-semibold mt-3 sm:mt-4 mb-1.5 sm:mb-2 tracking-tight">
                          {children}
                        </h3>
                      );
                    },

                    // Lists
                    ul({ children }) {
                      return (
                        <ul className="list-disc list-outside ml-6 my-2.5 space-y-1.5">
                          {children}
                        </ul>
                      );
                    },
                    ol({ children }) {
                      return (
                        <ol className="list-decimal list-outside ml-6 my-2.5 space-y-1.5">
                          {children}
                        </ol>
                      );
                    },
                    li({ children }) {
                      return <li className="leading-7 pl-1">{children}</li>;
                    },

                    // Blockquotes
                    blockquote({ children }) {
                      return (
                        <blockquote
                          className={`border-l-4 border-blue-500 pl-4 py-1 my-3 italic rounded-r-lg ${
                            darkMode ? "bg-blue-950/20 text-gray-300" : "bg-blue-50/60 text-gray-700"
                          }`}
                        >
                          {children}
                        </blockquote>
                      );
                    },

                    // Tables
                    table({ children }) {
                      return (
                        <div className="overflow-x-auto my-4 rounded-xl border border-gray-700/50 shadow-sm">
                          <table className="min-w-full divide-y divide-gray-700/50 text-sm">
                            {children}
                          </table>
                        </div>
                      );
                    },
                    thead({ children }) {
                      return (
                        <thead className={darkMode ? "bg-gray-800/80 text-gray-200" : "bg-gray-100 text-gray-800"}>
                          {children}
                        </thead>
                      );
                    },
                    th({ children }) {
                      return (
                        <th className="px-4 py-2.5 text-left font-semibold uppercase tracking-wider text-xs">
                          {children}
                        </th>
                      );
                    },
                    td({ children }) {
                      return (
                        <td
                          className={`px-4 py-2.5 border-t ${
                            darkMode ? "border-gray-800 text-gray-300" : "border-gray-200 text-gray-700"
                          }`}
                        >
                          {children}
                        </td>
                      );
                    },

                    // Links (strictly restrict to safe protocols)
                    a({ href, children }) {
                      const rawHref = typeof href === "string" ? href.trim() : "";
                      let isSafeUrl = false;
                      try {
                        if (rawHref.startsWith("#")) {
                          isSafeUrl = true;
                        } else {
                          const parsed = new URL(rawHref, window.location.origin);
                          isSafeUrl = ["http:", "https:", "mailto:"].includes(parsed.protocol);
                        }
                      } catch {
                        isSafeUrl = false;
                      }
                      if (!isSafeUrl) {
                        return <span className="underline decoration-dotted">{children}</span>;
                      }
                      return (
                        <a
                          href={rawHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-500 hover:text-blue-400 underline underline-offset-2 transition-colors font-medium"
                        >
                          {children}
                        </a>
                      );
                    },

                    // Strong
                    strong({ children }) {
                      return (
                        <strong className="font-semibold text-inherit">
                          {children}
                        </strong>
                      );
                    },
                  }}
                >
                  {content}
                </ReactMarkdown>

                {/* Blinking Cursor while streaming */}
                {!typingDone && (
                  <span className="inline-block w-2 h-4 bg-emerald-500 ml-1 animate-pulse align-middle rounded-sm" />
                )}
              </div>

              {/* 🌐 Live Web Search Citations */}
              {typingDone && webSources.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mt-3">
                  <span className="text-[11px] font-medium text-gray-500 mr-0.5">Web:</span>
                  {webSources.map((src, wIdx) => (
                    <a
                      key={`${src.url}-${wIdx}`}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] border transition-colors ${
                        darkMode
                          ? "bg-blue-950/30 border-blue-500/30 text-blue-300 hover:bg-blue-900/40"
                          : "bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100"
                      }`}
                      title={src.url}
                    >
                      <Globe size={11} className="shrink-0" />
                      <span className="max-w-[180px] truncate">{src.title}</span>
                    </a>
                  ))}
                </div>
              )}

              {/* 📚 RAG Source Citations (when grounded on uploaded files) */}
              {typingDone && sources.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mt-3">
                  <span className="text-[11px] font-medium text-gray-500 mr-0.5">Sources:</span>
                  {sources.map((src, sIdx) => (
                    <span
                      key={`${src.filename}-${src.chunkIndex}-${sIdx}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border ${
                        darkMode
                          ? "bg-emerald-950/30 border-emerald-500/30 text-emerald-300"
                          : "bg-emerald-50 border-emerald-200 text-emerald-700"
                      }`}
                    >
                      <FileText size={11} className="shrink-0" />
                      <span className="max-w-[160px] truncate">{src.filename}</span>
                      <span className="opacity-70">#{Number(src.chunkIndex || 0) + 1}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Action Buttons & Metadata Bar (ChatGPT style) */}
              {typingDone && (
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-3 mt-3 pt-2 text-xs text-gray-400 select-none">
                  <button
                    onClick={() => handleCopyMessage(content)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 sm:px-2 sm:py-1 rounded-md hover:bg-gray-700/40 hover:text-gray-200 transition-colors cursor-pointer"
                    title="Copy response"
                  >
                    {copied ? (
                      <>
                        <Check size={14} className="text-emerald-400" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} />
                        <span>Copy</span>
                      </>
                    )}
                  </button>

                  <button
                    onClick={() => speak(content)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 sm:px-2 sm:py-1 rounded-md hover:bg-gray-700/40 hover:text-gray-200 transition-colors cursor-pointer"
                    title={isSpeaking ? "Stop speaking" : "Read aloud"}
                  >
                    {isSpeaking ? (
                      <>
                        <VolumeX size={14} className="text-amber-400" />
                        <span className="text-amber-400">Stop</span>
                      </>
                    ) : (
                      <>
                        <Volume2 size={14} />
                        <span>Listen</span>
                      </>
                    )}
                  </button>

                  {isLatest && typeof onRegenerate === "function" && (
                    <button
                      onClick={onRegenerate}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 sm:px-2 sm:py-1 rounded-md hover:bg-gray-700/40 hover:text-gray-200 transition-colors cursor-pointer"
                      title="Regenerate response"
                    >
                      <RotateCcw size={13} />
                      <span>Regenerate</span>
                    </button>
                  )}

                  {modelUsed && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-800/50 text-gray-400 border border-gray-700/40">
                      {modelUsed}
                    </span>
                  )}

                  {timestamp && (
                    <span className="text-[11px] text-gray-500 sm:ml-auto">
                      {formatTime(timestamp)}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};