export const CONSTANTS = {
  AI_MODELS: {
    FAST: {
      name: "⚡ Fast (Groq Qwen 27B)",
      provider: "groq",
      model: "qwen/qwen3.8-27b",
      temperature: 0.6,
      maxTokens: 4096,
      topP: 0.9,
    },
    PRO: {
      name: "🧠 Smart (GPT OSS 120B)",
      provider: "groq",
      model: "openai/gpt-oss-120b",
      temperature: 0.7,
      maxTokens: 4096,
      topP: 0.9,
    },
    CREATIVE: {
      name: "🎨 Creative (Gemini Flash)",
      provider: "gemini",
      model: "gemini-3.5-flash",
      temperature: 0.8,
      maxTokens: 4096,
      topP: 0.9,
    },
  },
  VALID_MODEL_MODES: ["fast", "pro", "creative", "detailed"],
  VALID_PERSONAS: ["default", "coder", "hinglish", "tutor", "concise"],
  PERSONA_PROMPTS: {
    default: "",
    coder:
      "Respond as a Senior Principal Software Engineer. Prioritize production-grade, well-structured, secure, bug-free code, edge-case handling, and brief architectural trade-offs.",
    hinglish:
      "Respond in natural, friendly Hinglish (Hindi written in English script, mixed comfortably with technical English terms). Keep explanations relatable and easy to follow.",
    tutor:
      "Respond as a patient, encouraging teacher. Break complex ideas down step-by-step using simple analogies, worked examples, and finish with a quick check-for-understanding question.",
    concise:
      "Be ultra-concise and direct. Lead immediately with the answer in bullet points or 2–4 crisp lines. Skip filler introductions and fluff.",
  },
  FILE_TYPES: {
    // Strictly match types that fileService can safely parse and validate
    ALLOWED: [
      "image/jpeg",
      "image/png",
      "image/jpg",
      "application/pdf",
      "text/plain",
      "text/markdown",
      "text/csv",
      "text/javascript",
      "application/javascript",
      "application/json",
      "text/x-python",
      "application/x-python-code",
    ],
    ALLOWED_EXTENSIONS: [
      ".jpg",
      ".jpeg",
      ".png",
      ".pdf",
      ".txt",
      ".md",
      ".csv",
      ".js",
      ".json",
      ".py",
    ],
    MAX_SIZE_MB: 10,
  },
  GROQ: {
    MODEL: "qwen/qwen3.8-27b",
    TEMPERATURE: 0.6,
    MAX_TOKENS: 4096,
    TOP_P: 0.9,
    FREQUENCY_PENALTY: 0,
    PRESENCE_PENALTY: 0,
  },
};
