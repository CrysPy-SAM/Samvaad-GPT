import mongoose from "mongoose";
import { ENV } from "./env.js";

let isConnected = false;
let listenersAttached = false;
let reconnectTimer = null;

export const connectDB = async (retries = 5) => {
  if (isConnected) {
    console.log("✅ Using existing database connection");
    return;
  }

  if (!listenersAttached) {
    listenersAttached = true;

    mongoose.connection.on("disconnected", () => {
      console.warn("⚠️ MongoDB disconnected. Attempting to reconnect...");
      isConnected = false;
    });

    mongoose.connection.on("error", (err) => {
      console.error("❌ MongoDB error:", err.message);
      isConnected = false;
    });
  }

  try {
    const conn = await mongoose.connect(ENV.MONGODB_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });

    isConnected = true;
    console.log(`✅ MongoDB Connected: ${conn.connection.host}`);
  } catch (err) {
    console.error(`❌ MongoDB connection failed (${retries} retries left):`, err.message);

    if (retries > 0) {
      console.log("🔄 Retrying connection in 5 seconds...");
      await new Promise((resolve) => setTimeout(resolve, 5000));
      return connectDB(retries - 1);
    } else if (ENV.NODE_ENV !== "test") {
      console.error("⚠️ MongoDB connection failed permanently. Will retry in background every 15 seconds...");
      reconnectTimer = setTimeout(() => connectDB(3), 15000);
      if (reconnectTimer.unref) reconnectTimer.unref();
    } else {
      throw err;
    }
  }
};

export const disconnectDB = async () => {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (isConnected || mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
    isConnected = false;
    console.log("👋 MongoDB connection closed");
  }
};
