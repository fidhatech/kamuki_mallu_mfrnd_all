import mongoose from "mongoose";

// Single row: the coin packs users can buy, as coin amounts only. A pack's price is always
// credits × the platform coin value (PayoutPolicy.creditToMinor — the same rate withdrawals
// pay out at), so buying and cashing out a coin can never drift apart. Orders snapshot
// credits and amount when created, so a later change never touches an order already placed.
const topupCatalogSchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    packages: {
      type: [
        {
          _id: false,
          id: { type: String, required: true },
          credits: { type: Number, required: true, min: 1 },
        },
      ],
      default: undefined,
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("TopupCatalog", topupCatalogSchema);
