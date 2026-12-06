import mongoose from "mongoose";
import { CLIENT_APPS } from "../utils/clientApp.js";

// Identity rules differ by role:
//   user / service_provider → phone is the credential, email is optional profile data — or,
//                             for an account made with Google / Apple sign-in, googleId /
//                             appleId is the credential and there is no phone at all
//   admin                   → email + password, no phone (an admin login must not
//                             depend on SMS being deliverable)
const isPhoneRole = function () {
  return (this.role === "user" || this.role === "service_provider") && !this.googleId && !this.appleId;
};
const isAdminRole = function () {
  return this.role === "admin";
};

const userSchema = new mongoose.Schema(
  {
    phone: {
      type: String,
      required: [isPhoneRole, "phone is required for user and service_provider accounts"],
      trim: true,
      immutable: true,
    },
    phoneVerifiedAt: { type: Date },
    // Google's stable account id (the ID token's `sub`), for an account made with Google
    // sign-in. Never the email: a Google address can change hands, the `sub` can't.
    googleId: { type: String, trim: true, immutable: true },
    // The same for Sign in with Apple: Apple's stable user id (the token's `sub`).
    appleId: { type: String, trim: true, immutable: true },
    email: {
      type: String,
      required: [isAdminRole, "email is required for admin accounts"],
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: [isAdminRole, "passwordHash is required for admin accounts"],
      select: false,
    },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ["admin", "user", "service_provider"], required: true },
    // The app a member (`user`) account belongs to — each app has its own member accounts, so
    // one phone can be a member in every app. A creator signs in to every app with one account
    // and has no `app`. See utils/clientApp.js.
    app: { type: String, enum: CLIENT_APPS, immutable: true },
    // Plain `user` accounts have no `ServiceProviderProfile` to carry this on, so it lives
    // here instead — a `service_provider` keeps using `ServiceProviderProfile.dateOfBirth`
    // (already wired to `/api/provider/me`), so this field is only ever set for `user`.
    // Also doubles as one of the two signals `authService`'s `profileComplete` check reads
    // for the onboarding-wizard gate — see there for the other (`profilePhotoId`).
    dateOfBirth: { type: Date },
    // Account-level avatar, available to either phone role. A service_provider ALSO has
    // ServiceProviderProfile.profilePhotoId for their public creator-profile photo — that
    // one stays authoritative for anything discovery/public-facing shows, so a peer look-up
    // (chat, call history) tries it first and only falls back to this field, which exists
    // to give a plain `user` account (no ServiceProviderProfile at all) a photo of its own.
    profilePhotoId: { type: mongoose.Schema.Types.ObjectId, ref: "Media", default: null },
    // Set when the owner deletes their account (accountService). The row stays as an
    // anonymised "Deleted user" tombstone so other people's history keeps its references.
    deletedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Partial indexes, NOT plain `unique: true`. Mongo treats a missing field as null and a
// non-sparse unique index allows only one null — which would reject the second phone-only
// user (no email) or the second admin (no phone). Filtering on $type: "string" indexes only
// documents that actually carry the field.
// Unique per app, not globally: a member account exists once per app per phone / Google /
// Apple id. A creator has no `app` (null in the index), so there is still only one creator
// account per identity. That an identity is never BOTH a creator and a member is enforced in
// authService, not here.
userSchema.index(
  { phone: 1, app: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: "string" } } }
);
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: "string" } } }
);
userSchema.index(
  { googleId: 1, app: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: "string" } } }
);
userSchema.index(
  { appleId: 1, app: 1 },
  { unique: true, partialFilterExpression: { appleId: { $type: "string" } } }
);
userSchema.index({ role: 1 });
// admin's dashboard analytics signup time series (`User.aggregate([{ $match: { createdAt: {
// $gte: since }, role: { $ne: "admin" } } }, ...])`) filters by a date range with only a
// low-selectivity `$ne` on role — `{ role: 1 }` alone doesn't help a query shaped like that.
userSchema.index({ createdAt: -1 });

export default mongoose.model("User", userSchema);
