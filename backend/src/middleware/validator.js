import { ApiError } from "../utils/response.js";
import { CONSTANTS } from "../config/constants.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_DIGITS_REGEX = /^\+?\d[\d\s\-()]{8,20}$/;
const THREAD_ID_REGEX = /^[a-zA-Z0-9_-]{8,80}$/;

export const validateChatMessage = (req, res, next) => {
  const { message, modelMode, threadId, webSearch, persona, editMessageIndex } = req.body;

  if (!message || typeof message !== "string") {
    return next(new ApiError(400, "Message is required and must be a string"));
  }

  if (message.trim().length === 0) {
    return next(new ApiError(400, "Message cannot be empty"));
  }

  if (message.length > 4000) {
    return next(new ApiError(400, "Message is too long (max 4000 characters)"));
  }

  if (
    modelMode !== undefined &&
    modelMode !== null &&
    (typeof modelMode !== "string" ||
      !CONSTANTS.VALID_MODEL_MODES.includes(modelMode))
  ) {
    return next(new ApiError(400, "Invalid model mode specified"));
  }

  if (
    threadId !== undefined &&
    threadId !== null &&
    (typeof threadId !== "string" || !THREAD_ID_REGEX.test(threadId))
  ) {
    return next(new ApiError(400, "Invalid thread ID format"));
  }

  if (webSearch !== undefined && typeof webSearch !== "boolean") {
    return next(new ApiError(400, "webSearch must be a boolean"));
  }

  if (
    persona !== undefined &&
    persona !== null &&
    (typeof persona !== "string" || !CONSTANTS.VALID_PERSONAS.includes(persona))
  ) {
    return next(new ApiError(400, "Invalid persona specified"));
  }

  if (
    editMessageIndex !== undefined &&
    editMessageIndex !== null &&
    (!Number.isInteger(editMessageIndex) || editMessageIndex < 0 || editMessageIndex >= 1000)
  ) {
    return next(new ApiError(400, "editMessageIndex must be a non-negative integer"));
  }

  next();
};

export const validateThreadIdParam = (req, res, next) => {
  const { threadId } = req.params;
  if (!threadId || typeof threadId !== "string" || !THREAD_ID_REGEX.test(threadId)) {
    return next(new ApiError(400, "Invalid thread ID format"));
  }
  next();
};

export const validateRegistration = (req, res, next) => {
  const { name, email, password } = req.body;

  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    typeof password !== "string"
  ) {
    return next(new ApiError(400, "All fields are required"));
  }

  const trimmedName = name.trim();
  const normalizedEmail = email.trim().toLowerCase();

  if (!trimmedName || !normalizedEmail || !password) {
    return next(new ApiError(400, "All fields are required"));
  }

  if (trimmedName.length < 2 || trimmedName.length > 50) {
    return next(new ApiError(400, "Name must be between 2-50 characters"));
  }

  if (normalizedEmail.length > 254 || !EMAIL_REGEX.test(normalizedEmail)) {
    return next(new ApiError(400, "Invalid email format"));
  }

  if (password.length < 6) {
    return next(new ApiError(400, "Password must be at least 6 characters"));
  }

  if (password.length > 128) {
    return next(new ApiError(400, "Password must be at most 128 characters"));
  }

  next();
};

export const validateLogin = (req, res, next) => {
  const { email, password } = req.body;

  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password
  ) {
    return next(new ApiError(400, "Email and password are required"));
  }

  if (email.length > 254 || password.length > 128) {
    return next(new ApiError(401, "Invalid email or password"));
  }

  next();
};

export const validateSendOTP = (req, res, next) => {
  const { phone, name } = req.body;

  if (typeof phone !== "string" || !phone.trim()) {
    return next(new ApiError(400, "Phone number required"));
  }

  const trimmedPhone = phone.trim();
  const cleanedDigits = trimmedPhone.replace(/\D/g, "");
  if (
    !PHONE_DIGITS_REGEX.test(trimmedPhone) ||
    cleanedDigits.length < 10 ||
    cleanedDigits.length > 15
  ) {
    return next(
      new ApiError(400, "Please enter a valid phone number (10 to 15 digits)")
    );
  }

  if (name !== undefined && name !== null && typeof name !== "string") {
    return next(new ApiError(400, "Name must be a valid string"));
  }

  if (typeof name === "string" && name.trim().length > 50) {
    return next(new ApiError(400, "Name must be at most 50 characters"));
  }

  next();
};

export const validateVerifyOTP = (req, res, next) => {
  const { phone, otp, name } = req.body;

  if (
    typeof phone !== "string" ||
    !phone.trim() ||
    (typeof otp !== "string" && typeof otp !== "number")
  ) {
    return next(new ApiError(400, "Phone and OTP required"));
  }

  const cleanedDigits = phone.replace(/\D/g, "");
  if (cleanedDigits.length < 10 || cleanedDigits.length > 15) {
    return next(
      new ApiError(400, "Please enter a valid phone number (10 to 15 digits)")
    );
  }

  const cleanOtp = String(otp).trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return next(new ApiError(400, "A valid 6-digit OTP is required"));
  }

  if (name !== undefined && name !== null && typeof name !== "string") {
    return next(new ApiError(400, "Name must be a valid string"));
  }

  next();
};
