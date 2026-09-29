import PayoutMethod from "../models/PayoutMethod.js";
import PayoutSetting from "../models/PayoutSetting.js";
import { seal, open } from "../utils/secretBox.js";
import { getProvider } from "./payout/providers/index.js";
import { AppError } from "../utils/AppError.js";

const DOMAIN = "fidha-payout-v1";

export const getActiveProvider = async () => {
  const setting = await PayoutSetting.findOne({ singleton: "singleton" });
  const name = setting?.provider || "manual";
  const provider = getProvider(name);
  if (!provider) throw new AppError(503, `unknown payout provider "${name}"`);
  return provider;
};

const maskBank = (accountNumber) => `•••• ${String(accountNumber).slice(-4)}`;

const validateDetails = (type, details) => {
  if (type === "upi") {
    if (!details?.vpa || !String(details.vpa).includes("@")) {
      throw new AppError(400, "a valid UPI id (containing @) is required");
    }
    return;
  }
  if (type === "bank_account") {
    if (!details?.accountNumber || !details?.ifsc || !details?.accountHolderName) {
      throw new AppError(400, "accountNumber, ifsc and accountHolderName are required");
    }
    return;
  }
  throw new AppError(400, 'type must be "bank_account" or "upi"');
};

const serialize = (method) => ({
  id: method._id.toString(),
  type: method.type,
  label: method.label,
  verified: method.verified,
  isDefault: method.isDefault,
});

export const list = async (userId) => {
  const methods = await PayoutMethod.find({ userId }).sort({ createdAt: -1 });
  return methods.map(serialize);
};

export const add = async (userId, { type, details }) => {
  validateDetails(type, details);
  const provider = await getActiveProvider();

  const label = type === "upi" ? details.vpa : maskBank(details.accountNumber);
  const detailsSealed = seal(JSON.stringify(details), DOMAIN);

  const doc = { userId, type, label, detailsSealed, provider: provider.name };

  if (provider.name === "razorpayx") {
    const { contactId, fundAccountId } = await provider.createContactAndFundAccount({ userId, type, details });
    const { status, validationRef } = await provider.validateFundAccount({ fundAccountId });
    Object.assign(doc, {
      providerContactId: contactId,
      providerFundAccountId: fundAccountId,
      validationStatus: status,
      validationRef,
      verified: status === "completed",
    });
  } else {
    const { verified } = await provider.validateFundAccount();
    doc.verified = verified;
  }

  const isFirst = (await PayoutMethod.countDocuments({ userId })) === 0;
  if (isFirst) doc.isDefault = true;

  const created = await PayoutMethod.create(doc);
  return serialize(created);
};

// Internal — used only by payoutService when it actually needs the real account number/VPA to
// hand to a provider. Never returned by any controller.
export const openDetails = (method) => JSON.parse(open(method.detailsSealed, DOMAIN));
