import * as msg91 from "../providers/msg91.js";

export const smsChannel = {
  name: "sms",
  label: "SMS",
  // SMS is the primary channel and always available as long as msg91 is configured.
  isEnabled: () => Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_SMS_TEMPLATE_ID),
  send: async ({ to, code }) => {
    const { providerRequestId } = await msg91.sendSms({ to, code });
    return { provider: "msg91", providerRequestId };
  },
};
