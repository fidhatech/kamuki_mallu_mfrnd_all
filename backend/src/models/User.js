import mongoose from "mongoose";

// Identity rules differ by role:
//   user / service_provider → phone is the credential, email is optional profile data
//   admin                   → email + password, no phone (an admin login must not
//                             depend on SMS being deliverable)
const isPhoneRole = function () {
  return this.role === "user" || this.role === "service_provider";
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
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Partial indexes, NOT plain `unique: true`. Mongo treats a missing field as null and a
// non-sparse unique index allows only one null — which would reject the second phone-only
// user (no email) or the second admin (no phone). Filtering on $type: "string" indexes only
// documents that actually carry the field.
userSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: "string" } } }
);
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: "string" } } }
);
userSchema.index({ role: 1 });

export default mongoose.model("User", userSchema);
