import mongoose from "mongoose";

// Single row: what users pay for coins. `purchaseRate` is "₹amount buys N coins" (e.g. ₹100
// buys 1200). A pack may carry its own price — a deal like ₹199 for 3600 coins, which no single
// ratio can express — and a pack without one is priced at the ratio, rounded to the paisa. A ratio, not a per-coin price, because the client prices coins in bulk and a
// per-coin price like ₹0.0833 can't be held in whole paise. It is deliberately
// separate from what creators are paid per coin on withdrawal (PayoutPolicy.payoutRate):
// the gap between the two is the platform's margin on every coin. Orders snapshot credits and
// amount when created, so a later change never touches an order already placed.
const topupCatalogSchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    // Unset until an admin saves one; until then packs are priced at the withdrawal value, so
    // introducing this field re-priced nothing.
    purchaseRate: {
      amountMinor: { type: Number, min: 1 }, // paise
      credits: { type: Number, min: 1 },
    },
    // Legacy: paise per coin, from before the ratio. Read as { amountMinor: it, credits: 1 }.
    purchaseValueMinor: { type: Number, min: 1 },
    packages: {
      type: [
        {
          _id: false,
          id: { type: String, required: true },
          credits: { type: Number, required: true, min: 1 },
          // Paise. Unset = priced at purchaseRate.
          amountMinor: { type: Number, min: 1 },
        },
      ],
      default: undefined,
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("TopupCatalog", topupCatalogSchema);
