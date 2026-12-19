import mongoose from "mongoose";

// Phone numbers that accept a fixed OTP without any message being sent — for app-store
// review accounts and demos. `code` is stored in plaintext BY DESIGN: an admin has to be
// able to read it back to hand to a reviewer. Treat this collection as sensitive.
const bypassNumberSchema = new mongoose.Schema(
  {
    phone: { type: String, required: true, unique: true, trim: true },
    code: { type: String, required: true, trim: true },
    // Role assigned to the account if it doesn't exist yet on first bypass login.
    role: { type: String, enum: ["user", "service_provider"], required: true },
    name: { type: String, required: true, trim: true },
    note: { type: String, trim: true },
    isActive: { type: Boolean, default: true },
    expiresAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

bypassNumberSchema.index({ isActive: 1 });

export default mongoose.model("BypassNumber", bypassNumberSchema);
