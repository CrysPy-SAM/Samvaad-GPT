import twilio from "twilio";
import { ENV } from "../config/env.js";
import { ApiError } from "../utils/response.js";
import { logger } from "../utils/logger.js";

let twilioClient = null;

if (ENV.TWILIO_ACCOUNT_SID && ENV.TWILIO_AUTH_TOKEN) {
  twilioClient = twilio(ENV.TWILIO_ACCOUNT_SID, ENV.TWILIO_AUTH_TOKEN);
}

export const formatPhone = (phone) => {
  const cleaned = String(phone).trim().replace(/[^\d+]/g, "");
  if (cleaned.startsWith("+")) return cleaned;
  // Normalize 10-digit Indian local numbers to E.164; otherwise prepend +
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
};

export const twilioService = {
  sendOTP: async (phone) => {
    if (!twilioClient || !ENV.TWILIO_VERIFY_SID) {
      throw new ApiError(503, "SMS verification service is not configured");
    }

    try {
      const recipient = formatPhone(phone);
      const verification = await twilioClient.verify.v2
        .services(ENV.TWILIO_VERIFY_SID)
        .verifications.create({ to: recipient, channel: "sms" });

      logger.info(`OTP sent successfully to phone ending in ${recipient.slice(-4)}`);
      return verification;
    } catch (err) {
      logger.error("OTP Send Error:", err.message);
      if (err.message && err.message.toLowerCase().includes("unverified")) {
        throw new ApiError(
          400,
          "This phone number is not verified for SMS delivery yet. Please log in via Email."
        );
      }
      throw new ApiError(502, "Failed to send OTP. Please try again later or use Email login.");
    }
  },

  verifyOTP: async (phone, otp) => {
    if (!twilioClient || !ENV.TWILIO_VERIFY_SID) {
      throw new ApiError(503, "SMS verification service is not configured");
    }

    try {
      const recipient = formatPhone(phone);
      const verification = await twilioClient.verify.v2
        .services(ENV.TWILIO_VERIFY_SID)
        .verificationChecks.create({ to: recipient, code: String(otp).trim() });

      return verification.status === "approved";
    } catch (err) {
      logger.error("OTP Verify Error:", err.message);
      throw new ApiError(400, "Invalid or expired OTP");
    }
  },
};
