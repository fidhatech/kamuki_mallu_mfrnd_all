import { toMsg91Format } from "../../../utils/phone.js";
import { AppError } from "../../../utils/AppError.js";
import appLogger from "../../../utils/appLogger.js";

// The ONLY module that knows msg91 exists. Channel adapters call these two functions;
// swapping to another provider means rewriting this file and nothing else.

const CONTROL_BASE = "https://control.msg91.com/api/v5";
const API_BASE = "https://api.msg91.com/api/v5";

const requireEnv = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new AppError(500, `${name} is not configured`);
  }
  return value;
};

const postJson = async (url, body, authKey) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { authkey: authKey, "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });

  let parsed;
  const text = await res.text();
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  return { httpStatus: res.status, body: parsed };
};

// msg91 answers 200 with {"type":"error"} or {"hasError":true} for domain failures, so the
// HTTP status alone is not a success signal.
const isFailure = ({ httpStatus, body }) =>
  httpStatus >= 400 || body?.type === "error" || body?.hasError === true;

const failureMessage = (body) =>
  body?.message || body?.errors || body?.msg || "msg91 rejected the request";

export const sendSms = async ({ to, code }) => {
  const authKey = requireEnv("MSG91_AUTH_KEY");
  const templateId = requireEnv("MSG91_SMS_TEMPLATE_ID");

  const url = new URL(`${CONTROL_BASE}/otp`);
  url.searchParams.set("template_id", templateId);
  url.searchParams.set("mobile", toMsg91Format(to));
  // We supply the code so the app owns verification (needed for bypass + same-code resend).
  url.searchParams.set("otp", code);
  if (process.env.MSG91_SENDER_ID) {
    url.searchParams.set("sender", process.env.MSG91_SENDER_ID);
  }

  const result = await postJson(url.toString(), {}, authKey);
  if (isFailure(result)) {
    appLogger.error(`msg91 SMS send failed: ${JSON.stringify(result.body)}`, "OTP");
    throw new AppError(502, `SMS delivery failed: ${failureMessage(result.body)}`);
  }

  return { providerRequestId: result.body?.request_id ?? null };
};

// NOTE: written to msg91's documented bulk-outbound shape but NOT verified against a live
// WABA — this account has none provisioned. Ships disabled behind OTP_WHATSAPP_ENABLED.
export const sendWhatsApp = async ({ to, code }) => {
  const authKey = requireEnv("MSG91_AUTH_KEY");
  const templateName = requireEnv("MSG91_WHATSAPP_TEMPLATE_NAME");
  const integratedNumber = requireEnv("MSG91_WHATSAPP_NUMBER");

  const payload = {
    integrated_number: integratedNumber,
    content_type: "template",
    payload: {
      messaging_product: "whatsapp",
      type: "template",
      template: {
        name: templateName,
        language: {
          code: process.env.MSG91_WHATSAPP_LANG || "en",
          policy: "deterministic",
        },
        to_and_components: [
          {
            to: [toMsg91Format(to)],
            components: { body_1: { type: "text", value: code } },
          },
        ],
      },
    },
  };

  const result = await postJson(
    `${API_BASE}/whatsapp/whatsapp-outbound-message/bulk/`,
    payload,
    authKey
  );
  if (isFailure(result)) {
    appLogger.error(`msg91 WhatsApp send failed: ${JSON.stringify(result.body)}`, "OTP");
    throw new AppError(502, `WhatsApp delivery failed: ${failureMessage(result.body)}`);
  }

  return { providerRequestId: result.body?.request_id ?? null };
};
