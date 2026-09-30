import mongoose from "mongoose";

// Single row: free coins every new account gets the moment it's created, per role. 0 = off.
// A creator's coins are withdrawable, so a creator welcome bonus is real money — it defaults
// off like the rest.
const bonusSettingsSchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    signupBonus: {
      user: { type: Number, min: 0, default: 0 },
      service_provider: { type: Number, min: 0, default: 0 },
    },
    // Shown with the welcome bonus in the app and on the ledger row.
    signupMessage: { type: String, trim: true, maxlength: 200, default: "Welcome bonus" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("BonusSettings", bonusSettingsSchema);
