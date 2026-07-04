import mongoose from "mongoose";

const serviceProviderProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    ratePerMinute: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: false, updatedAt: true } }
);

export default mongoose.model("ServiceProviderProfile", serviceProviderProfileSchema);
