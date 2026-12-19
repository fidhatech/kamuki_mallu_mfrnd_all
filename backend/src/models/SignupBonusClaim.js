import mongoose from "mongoose";

// One row per sign-in identity (phone number, Google account, Apple account) that has been
// paid a welcome bonus. It outlives the account on purpose: deleting an account frees its
// phone / Google / Apple id so the same person can sign up again, and without this row the
// new account would be paid the welcome bonus a second time.
//
// Only a SHA-256 hash of the identity is stored, never the phone number or provider id itself,
// so the deleted account stays anonymised.
const signupBonusClaimSchema = new mongoose.Schema(
  {
    identityHash: { type: String, required: true, unique: true },
    // The account that was paid — for support look-ups; it may since have been deleted.
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export default mongoose.model("SignupBonusClaim", signupBonusClaimSchema);
