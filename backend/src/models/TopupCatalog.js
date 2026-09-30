import mongoose from "mongoose";

// Single row: what users pay for coins. `purchaseValueMinor` is paise per coin and every
// pack (stored as a coin amount only) is priced credits × that value. It is deliberately
// separate from what creators are paid per coin on withdrawal (PayoutPolicy.creditToMinor):
// the gap between the two is the platform's margin on every coin. Orders snapshot credits and
// amount when created, so a later change never touches an order already placed.
const topupCatalogSchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    // Unset until an admin saves one; until then packs are priced at the withdrawal value, so
    // introducing this field re-priced nothing.
    purchaseValueMinor: { type: Number, min: 1 },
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
