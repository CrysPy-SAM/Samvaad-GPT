import mongoose from "mongoose";

const DocumentChunkSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    threadId: {
      type: String,
      required: true,
      index: true,
    },
    filename: {
      type: String,
      required: true,
      maxlength: 120,
      trim: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
      min: 0,
    },
    text: {
      type: String,
      required: true,
      maxlength: 2000,
    },
    // 768-dim Matryoshka vector from gemini-embedding-001 (empty when falling back to keyword mode)
    embedding: {
      type: [Number],
      default: [],
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: "document_chunks",
  }
);

DocumentChunkSchema.index({ userId: 1, threadId: 1, chunkIndex: 1 });

export default mongoose.model("DocumentChunk", DocumentChunkSchema);
