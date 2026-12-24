// Deprecated: Use aiService.js instead. Retained only for compatibility with hardened defaults.
import { aiService } from "./aiService.js";

export const groqService = {
  getAIResponse: async (messages, systemPrompt = null) => {
    return aiService.getAIResponse(messages, "fast", systemPrompt);
  },
};
