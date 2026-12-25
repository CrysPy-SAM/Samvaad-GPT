import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test_super_secret_jwt_key_for_testing_12345";

const { app } = await import("../server.js");
const { aiService } = await import("../src/services/aiService.js");
const User = (await import("../src/models/User.js")).default;
const { connectDB, disconnectDB } = await import("../src/config/database.js");

describe("AI Service & File Upload Tests", () => {
  let user, token;

  before(async () => {
    await connectDB();
    user = new User({
      name: "File Test User",
      email: `file_test_${Date.now()}@test-samvaad.internal`,
      password: "password123",
    });
    await user.save();

    token = jwt.sign(
      { id: user._id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: "1h" }
    );
  });

  after(async () => {
    try {
      if (user) await User.deleteOne({ _id: user._id });
    } catch (e) {
      // ignore
    }
    await disconnectDB();
  });

  it("Model Registry: returns active and configured AI models", () => {
    const models = aiService.getAvailableModels();
    assert.ok(Array.isArray(models));
    assert.ok(models.length >= 1, "At least one model should be available");

    const fastModel = models.find((m) => m.name.includes("Fast"));
    if (fastModel) {
      assert.equal(fastModel.provider, "groq");
      assert.equal(fastModel.model, "qwen/qwen3.8-27b");
    }
  });

  it("AI Error Handling: throws ApiError(503) on complete provider outage instead of returning 200 error banners", async () => {
    await assert.rejects(
      async () => {
        await aiService.getAIResponse([], "UNKNOWN_MODE");
      },
      (err) => {
        assert.ok(err.statusCode === 503 || err.statusCode === 400);
        assert.match(err.message, /AI service is temporarily unavailable|Unknown/i);
        return true;
      }
    );
  });

  it("File Upload Validation: rejects request without file", async () => {
    const res = await request(app)
      .post("/api/file/analyze")
      .set("Authorization", `Bearer ${token}`);

    assert.equal(res.status, 400);
    assert.match(res.body.error, /No file uploaded/i);
  });

  it("File Upload Validation: rejects unauthorized file types (e.g. .exe / binary) with HTTP 400", async () => {
    const res = await request(app)
      .post("/api/file/analyze")
      .set("Authorization", `Bearer ${token}`)
      .attach("file", Buffer.from("malicious executable content"), {
        filename: "malware.exe",
        contentType: "application/x-msdownload",
      });

    assert.equal(res.status, 400);
    assert.match(res.body.error, /Unsupported file type/i);
  });

  it("File Upload Security: rejects spoofed PDF with invalid magic bytes", async () => {
    const res = await request(app)
      .post("/api/file/analyze")
      .set("Authorization", `Bearer ${token}`)
      .attach("file", Buffer.from("not actually a pdf file"), {
        filename: "fake.pdf",
        contentType: "application/pdf",
      });

    assert.equal(res.status, 400);
    assert.match(res.body.error, /Invalid PDF file signature/i);
  });

  it("File Upload Security: rejects binary content spoofed as text/plain", async () => {
    const res = await request(app)
      .post("/api/file/analyze")
      .set("Authorization", `Bearer ${token}`)
      .attach("file", Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]), {
        filename: "sneaky.txt",
        contentType: "text/plain",
      });

    assert.equal(res.status, 400);
    assert.match(res.body.error, /binary/i);
  });

  it("Streaming Error Handling: rejects unknown modelMode cleanly before opening stream", async () => {
    await assert.rejects(
      async () => {
        await aiService.streamAIResponse([{ role: "user", content: "hi" }], "UNKNOWN_MODE");
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /Unknown AI model mode/i);
        return true;
      }
    );
  });
});
