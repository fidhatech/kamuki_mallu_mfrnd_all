import mongoose from "mongoose";

const authAuditLogSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: [
        "bypass_login",
        "bypass_created",
        "bypass_updated",
        "bypass_deleted",
        "admin_login",
        "admin_bootstrapped",
        "admin_override_creator",
        "admin_update_platform_pricing",
        "admin_bulk_suspend_creator",
        "admin_bulk_restore_creator",
        "admin_bulk_takedown_content",
        "admin_bulk_restore_content",
        "admin_create_content_for_creator",
        "admin_razorpay_mode_change",
        "admin_topup_refund",
        "admin_coin_settings_change",
        "admin_bonus_settings_change",
        "admin_coin_grant",
        "admin_coin_deduct",
        "admin_payout_send",
        "admin_payout_reject",
        "admin_payout_reconcile",
        "admin_payout_provider_change",
        "admin_payout_policy_change",
        "admin_test_push",
        "admin_device_removed",
        "account_deleted",
      ],
      required: true,
    },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    phone: { type: String },
    meta: { type: mongoose.Schema.Types.Mixed },
    ip: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

authAuditLogSchema.index({ createdAt: -1 });
authAuditLogSchema.index({ action: 1, createdAt: -1 });

export default mongoose.model("AuthAuditLog", authAuditLogSchema);
