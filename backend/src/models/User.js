import mongoose from "mongoose";
import bcrypt from "bcrypt";

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 2,
    maxlength: 50,
  },
  email: {
    type: String,
    unique: true,
    lowercase: true,
    trim: true,
    match: [/^\S+@\S+\.\S+$/, "Invalid email format"],
    sparse: true // allow nulls while keeping unique index
  },
  password: {
    type: String,
    minlength: 6,
  },
  phone: {
    type: String,
    unique: true,
    sparse: true, // allow nulls but unique if present
    trim: true
  },
  phoneVerified: {
    type: Boolean,
    default: false
  },
  preferences: {
    aiModel: {
      type: String,
      default: "fast",
      enum: ["fast", "pro", "creative", "detailed"]
    }
  },
  tokenInvalidatedBefore: {
    type: Date,
    default: null
  },
  tokenVersion: {
    type: Number,
    default: 0
  },
  createdAt: {
    type: Date,
    default: Date.now,
  }
});

// 🔐 Hash password before saving (only if modified and present)
userSchema.pre("save", async function(next) {
  if (!this.isModified("password") || !this.password) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// 🧠 Compare passwords
userSchema.methods.comparePassword = async function(candidate) {
  if (!this.password || typeof candidate !== "string") return false;
  return bcrypt.compare(candidate, this.password);
};

// 🛡️ Never leak sensitive internal fields when serialized
userSchema.set("toJSON", {
  transform: function(doc, ret) {
    delete ret.password;
    delete ret.tokenInvalidatedBefore;
    delete ret.tokenVersion;
    delete ret.__v;
    return ret;
  }
});

export default mongoose.model("User", userSchema);
