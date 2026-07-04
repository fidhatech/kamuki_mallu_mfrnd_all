import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ["admin", "user", "service_provider"], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

userSchema.index({ role: 1 });

export default mongoose.model("User", userSchema);
