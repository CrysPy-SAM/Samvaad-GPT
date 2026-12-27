import { describe, it } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_super_secret_jwt_key_for_testing_12345";

const { app } = await import("../server.js");
const { aiService } = await import("../src/services/aiService.js");

describe("Web Search Citations, Personas & Auto-Title Tests", () => {
  it("extractWebSources: extracts valid http/https links, blocks dangerous protocols, and deduplicates", () => {
    const tools = [
      {
        type: "browser_search",
        search_results: [
          { title: "Node Docs", url: "https://nodejs.org/en/docs" },
          { title: "Duplicate Node Docs", url: "https://nodejs.org/en/docs" },
          { title: "Evil JS", url: "javascript:alert(1)" },
          { title: "Data URI", url: "data:text/html,<h1>xss</h1>" },
          { title: "", url: "http://example.com/news" },
        ],
      },
      {
        type: "browser_search",
        output: JSON.stringify({
          results: [{ title: "Groq", url: "https://groq.com/" }],
        }),
      },
    ];

    const sources = aiService.extractWebSources(tools);
    assert.equal(sources.length, 3);
    assert.equal(sources[0].title, "Node Docs");
    assert.equal(sources[0].url, "https://nodejs.org/en/docs");
    assert.equal(sources[1].title, "example.com");
    assert.equal(sources[2].title, "Groq");
  });

  it("extractWebSources: caps results at 8 sources", () => {
    const many = Array.from({ length: 15 }, (_, i) => ({
      title: `Source ${i}`,
      url: `https://example.com/page-${i}`,
    }));
    const sources = aiService.extractWebSources([{ search_results: many }]);
    assert.equal(sources.length, 8);
  });

  it("applyPersona: appends allowlisted persona prompt and ignores unknown/prototype keys", () => {
    const base = "Base system prompt.";
    const hinglish = aiService.applyPersona(base, "hinglish");
    assert.match(hinglish, /Hinglish/i);

    const coder = aiService.applyPersona(base, "coder");
    assert.match(coder, /Senior Principal Software Engineer/i);

    assert.equal(aiService.applyPersona(base, "default"), base);
    assert.equal(aiService.applyPersona(base, "constructor"), base);
    assert.equal(aiService.applyPersona(base, "__proto__"), base);
  });

  it("Validator: rejects non-boolean webSearch and unknown persona with HTTP 400", async () => {
    const resBadWeb = await request(app)
      .post("/api/chat/stream")
      .send({ message: "hello", webSearch: "yes" });
    assert.equal(resBadWeb.status, 400);
    assert.match(resBadWeb.body.error, /webSearch must be a boolean/i);

    const resBadPersona = await request(app)
      .post("/api/chat/stream")
      .send({ message: "hello", persona: "jailbreak_admin" });
    assert.equal(resBadPersona.status, 400);
    assert.match(resBadPersona.body.error, /Invalid persona/i);
  });
});
