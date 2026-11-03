import mongoose from "mongoose";
import appLogger from "../utils/appLogger.js";

// Phase 4 changed `email` from a required unique field to an optional one, and added an
// optional-for-admins `phone`. Both now use PARTIAL unique indexes, because Mongo treats a
// missing field as null and a plain unique index permits only one null — which would reject
// the second phone-only user.
//
// Mongoose will not alter an index that already exists with different options, so the legacy
// `email_1` index has to be dropped explicitly on any database created before this change.
export const ensureUserIndexes = async () => {
  const collection = mongoose.connection.collection("users");

  let existing;
  try {
    existing = await collection.indexes();
  } catch {
    return; // Collection doesn't exist yet; Mongoose will build the right indexes on first write.
  }

  const legacyEmail = existing.find(
    (ix) => ix.name === "email_1" && ix.unique && !ix.partialFilterExpression && !ix.sparse
  );

  if (legacyEmail) {
    await collection.dropIndex("email_1");
    appLogger.info(
      "Dropped legacy non-partial unique index email_1 (superseded by a partial index)",
      "DB"
    );
  }

  await mongoose.model("User").syncIndexes();
};

// WalletTransaction used to carry a `{ walletId: 1, createdAt: -1 }` index that nothing ever
// queried by (every read filters by userId, not walletId) — pure write-cost dead weight on the
// single busiest collection in the app. Mongoose's default autoIndex only ever ADDS indexes
// newly declared on the schema; it never drops one that's no longer there. syncIndexes() is
// what actually removes it from a database that already built it, and also builds the two new
// `type`-inclusive compound indexes the schema now declares.
export const ensureWalletTransactionIndexes = async () => {
  const collection = mongoose.connection.collection("wallettransactions");

  try {
    await collection.indexes();
  } catch {
    return; // Collection doesn't exist yet; Mongoose will build the right indexes on first write.
  }

  await mongoose.model("WalletTransaction").syncIndexes();
};

// New collections for creator payouts. Nothing to migrate away from yet, but indexed from day
// one via the same syncIndexes() migration every other collection here uses, rather than
// relying on autoIndex to build them lazily on first write — same discipline the index audit
// that added ensureWalletTransactionIndexes() called out for whatever this task added.
export const ensurePayoutIndexes = async () => {
  await mongoose.model("PayoutMethod").syncIndexes();
  await mongoose.model("WithdrawalRequest").syncIndexes();
  await mongoose.model("PayoutSetting").syncIndexes();
  await mongoose.model("PayoutPolicy").syncIndexes();
};

// Push devices, the push send log and the in-app notification list. The Device unique-token index is what makes
// POST /api/devices idempotent, so it must exist before the first registration, not lazily.
export const ensurePushIndexes = async () => {
  await mongoose.model("Device").syncIndexes();
  await mongoose.model("PushLog").syncIndexes();
  // Profile → Notifications: per-user newest-first, the unread badge, and the 90-day TTL.
  await mongoose.model("Notification").syncIndexes();
};

// Welcome-bonus claims. The unique identityHash index is what stops a re-registration (or two
// racing signups) on the same phone / Google / Apple id from being paid the bonus twice, so it
// must exist before the first signup, not lazily.
export const ensureBonusClaimIndexes = async () => {
  await mongoose.model("SignupBonusClaim").syncIndexes();
};
