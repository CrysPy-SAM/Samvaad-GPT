import { ENV } from "../config/env.js";
import { ApiError } from "../utils/response.js";

export const errorHandler = (err, req, res, next) => {
  if (ENV.NODE_ENV !== "production") {
    console.error("❌ Error:", err);
  } else {
    console.error("❌ Error:", err.name, err.statusCode || 500, err.message);
  }

  let statusCode = err.statusCode || 500;
  let message = "Internal server error";

  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    message = err.message;
  } else if (err.name === "MulterError") {
    if (err.code === "LIMIT_FILE_SIZE") {
      statusCode = 413;
      message = "File exceeds the maximum allowed size (10MB).";
    } else if (err.code === "LIMIT_FILE_COUNT") {
      statusCode = 400;
      message = "Only one file can be uploaded at a time.";
    } else {
      statusCode = 400;
      message = "Invalid file upload request.";
    }
  } else if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    statusCode = 400;
    message = "Invalid JSON payload.";
  } else if (err.message && err.message.includes("CORS")) {
    statusCode = 403;
    message = err.message;
  } else if (err.name === "ValidationError") {
    statusCode = 400;
    message = err.message || "Validation failed.";
  } else if (err.name === "CastError") {
    statusCode = 400;
    message = "Invalid identifier format.";
  } else if (err.code === 11000) {
    statusCode = 409;
    message = "A record with this value already exists.";
  } else if (ENV.NODE_ENV !== "production" && err.message) {
    message = err.message;
  }

  const response = {
    success: false,
    error: message,
    ...(ENV.NODE_ENV === "development" && { stack: err.stack }),
  };

  res.status(statusCode).json(response);
};

export const notFoundHandler = (req, res) => {
  res.status(404).json({
    success: false,
    error: "Route not found",
  });
};
