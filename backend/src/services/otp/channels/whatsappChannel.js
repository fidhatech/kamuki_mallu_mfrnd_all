import * as msg91 from "../providers/msg91.js";

export const whatsappChannel = {
  name: "whatsapp",
  label: "WhatsApp",
  // Off by default. Needs a provisioned WABA number and a Meta-approved AUTHENTICATION
  // template — neither of which exists on the account yet. Flip OTP_WHATSAPP_ENABLED once
  // both are in place; no other code changes.
  isEnabled: () =>
    process.env.OTP_WHATSAPP_ENABLED === "true" &&
    Boolean(
      process.env.MSG91_AUTH_KEY &&
        process.env.MSG91_WHATSAPP_TEMPLATE_NAME &&
        process.env.MSG91_WHATSAPP_NUMBER
    ),
  send: async ({ to, code }) => {
    const { providerRequestId } = await msg91.sendWhatsApp({ to, code });
    return { provider: "msg91", providerRequestId };
  },
};
