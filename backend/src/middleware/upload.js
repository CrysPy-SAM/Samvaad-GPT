import multer from "multer";
import path from "path";
import crypto from "crypto";
import fs from "fs/promises";
import { CONSTANTS } from "../config/constants.js";
import { ENV } from "../config/env.js";
import { ApiError } from "../utils/response.js";

export const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");

const MIME_TO_EXT = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "text/csv": ".csv",
  "text/javascript": ".js",
  "application/javascript": ".js",
  "application/json": ".json",
  "text/x-python": ".py",
  "application/x-python-code": ".py",
};

const storage = multer.diskStorage({
  destination: async (req, file, cb) => {
    try {
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
      cb(null, UPLOAD_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const ext = MIME_TO_EXT[file.mimetype] || ".bin";
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

export const upload = multer({
  storage,
  limits: {
    fileSize: ENV.MAX_FILE_SIZE,
    files: 1,
    fields: 5,
    fieldNameSize: 100,
  },
  fileFilter: (req, file, cb) => {
    const originalExt = path.extname(file.originalname || "").toLowerCase();
    const isAllowedMime = CONSTANTS.FILE_TYPES.ALLOWED.includes(file.mimetype);
    const isAllowedExt =
      !originalExt || CONSTANTS.FILE_TYPES.ALLOWED_EXTENSIONS.includes(originalExt);

    if (isAllowedMime && isAllowedExt) {
      cb(null, true);
    } else {
      cb(
        new ApiError(
          400,
          "Unsupported file type. Allowed: PDF, TXT, MD, CSV, JS, JSON, PY, JPG, PNG"
        ),
        false
      );
    }
  },
});
