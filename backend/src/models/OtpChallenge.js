import mongoose from "mongoose";

// One challenge holds one code. Each send is a delivery attempt appended to `deliveries`,
// so "resend on WhatsApp" re-delivers the SAME code rather than issuing a competing one.
const deliverySchema = new mongoose.Schema(
  {
    channel: { type: String, required: true },
    provider: { type: String, required: true },
    providerRequestId: { type: String },
    status: { type: String, enum: ["sent", "failed"], required: true },
    error: { type: String },
    sentAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const otpChallengeSchema = new mongoose.Schema(
  {
    phone: { type: String, required: true },
    // AES-256-GCM sealed code. Encrypted rather than hashed because the product re-delivers
    // the SAME code on a fallback channel, which a one-way hash would make impossible.
    codeCipher: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    resendCount: { type: Number, default: 0 },
    deliveries: { type: [deliverySchema], default: [] },
    isBypass: { type: Boolean, default: false },
    consumedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// TTL index: Mongo reaps expired challenges on its own, so the collection cannot grow
// without bound no matter how much OTP traffic the app takes.
otpChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// Backs the per-phone hourly rate-limit count.
otpChallengeSchema.index({ phone: 1, createdAt: -1 });

export default mongoose.model("OtpChallenge", otpChallengeSchema);
