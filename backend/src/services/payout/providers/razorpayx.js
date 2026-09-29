import crypto from "node:crypto";
import { AppError } from "../../../utils/AppError.js";
import appLogger from "../../../utils/appLogger.js";

// The only module that talks to RazorpayX or reads its keys — same containment as
// topup/providers/razorpay.js and storage/providers/s3.js. Tests mock this file at the module
// boundary; no test ever calls the real RazorpayX API.
//
// Raw HTTP (native fetch) rather than the `razorpay` npm SDK: the installed SDK version
// (2.9.8) has no `payouts`/`contacts`/`fundAccountValidation` resources at all — only
// `fundAccount.create/fetch` — and its generic `api.post` has no way to attach the
// `X-Payout-Idempotency` header RazorpayX has required on every payout create call since
// March 2025. Hitting the documented REST endpoints directly avoids depending on an SDK that
// doesn't wrap this product.

export const name = "razorpayx";

const BASE_URL = "https://api.razorpay.com/v1";
const REQUIRED_ENV = ["RAZORPAYX_KEY_ID", "RAZORPAYX_KEY_SECRET", "RAZORPAYX_ACCOUNT_NUMBER"];

export const isConfigured = () => REQUIRED_ENV.every((k) => Boolean(process.env[k]));

const requireConfigured = () => {
  if (!isConfigured()) {
    throw new AppError(503, "razorpayx is not configured — set RAZORPAYX_KEY_ID/KEY_SECRET/ACCOUNT_NUMBER");
  }
};

const authHeader = () =>
  `Basic ${Buffer.from(`${process.env.RAZORPAYX_KEY_ID}:${process.env.RAZORPAYX_KEY_SECRET}`).toString("base64")}`;

const rzpRequest = async (method, path, body, extraHeaders = {}) => {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = json?.error?.description || `razorpayx request failed with ${res.status}`;
    throw Object.assign(new Error(message), { razorpayxStatus: res.status, razorpayxBody: json });
  }
  return json;
};

export const createContactAndFundAccount = async ({ userId, type, details }) => {
  requireConfigured();

  let contact;
  try {
    contact = await rzpRequest("POST", "/contacts", { type: "customer", reference_id: String(userId) });
  } catch (err) {
    appLogger.error(`RazorpayX contact creation failed for user ${userId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider contact creation failed — please try again");
  }

  const fundAccountBody =
    type === "upi"
      ? { contact_id: contact.id, account_type: "vpa", vpa: { address: details.vpa } }
      : {
          contact_id: contact.id,
          account_type: "bank_account",
          bank_account: {
            name: details.accountHolderName,
            ifsc: details.ifsc,
            account_number: details.accountNumber,
          },
        };

  let fundAccount;
  try {
    fundAccount = await rzpRequest("POST", "/fund_accounts", fundAccountBody);
  } catch (err) {
    appLogger.error(`RazorpayX fund account creation failed for user ${userId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider fund account creation failed — please try again");
  }

  return { contactId: contact.id, fundAccountId: fundAccount.id };
};

// Fund Account Validation is synchronous in the overwhelming majority of cases; a `pending`
// result is a legitimate (if rare) outcome, not an error — resolved later by the same admin
// reconcile path a stuck payout uses.
export const validateFundAccount = async ({ fundAccountId }) => {
  requireConfigured();
  let validation;
  try {
    validation = await rzpRequest("POST", "/fund_accounts/validations", {
      account_number: process.env.RAZORPAYX_ACCOUNT_NUMBER,
      fund_account: { id: fundAccountId },
      amount: 100,
      currency: "INR",
    });
  } catch (err) {
    appLogger.error(`RazorpayX fund account validation failed for ${fundAccountId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider account validation request failed — please try again");
  }
  const status = validation.status === "completed" ? "completed" : validation.status === "failed" ? "failed" : "pending";
  return { status, validationRef: validation.id };
};

export const sendPayout = async ({ withdrawalId, fundAccountId, amountMinor, currency, idempotencyKey }) => {
  requireConfigured();
  try {
    const payout = await rzpRequest(
      "POST",
      "/payouts",
      {
        account_number: process.env.RAZORPAYX_ACCOUNT_NUMBER,
        fund_account_id: fundAccountId,
        amount: amountMinor,
        currency,
        mode: "IMPS",
        purpose: "payout",
        queue_if_low_balance: false,
        reference_id: withdrawalId,
        narration: "Creator payout",
      },
      { "X-Payout-Idempotency": idempotencyKey }
    );
    return { providerPayoutId: payout.id, status: payout.status };
  } catch (err) {
    appLogger.error(`RazorpayX payout send failed for withdrawal ${withdrawalId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider send request failed");
  }
};

export const fetchPayout = async ({ providerPayoutId }) => {
  requireConfigured();
  try {
    const payout = await rzpRequest("GET", `/payouts/${providerPayoutId}`);
    return { status: payout.status, failureReason: payout.status_details?.reason ?? null };
  } catch (err) {
    appLogger.error(`RazorpayX payout fetch failed for ${providerPayoutId}: ${err.message}`, "PAYOUT", err);
    throw new AppError(502, "payout provider fetch request failed");
  }
};

const timingSafeEqualHex = (a, b) => {
  const bufA = Buffer.from(a || "", "utf8");
  const bufB = Buffer.from(b || "", "utf8");
  return bufA.length === bufB.length && bufA.length > 0 && crypto.timingSafeEqual(bufA, bufB);
};

const TERMINAL_STATUSES = new Set(["processed", "reversed", "rejected", "failed"]);

/** Same HMAC-SHA256-over-raw-body scheme as topup/providers/razorpay.js's parseWebhook, a
 * different secret (RAZORPAYX_WEBHOOK_SECRET) and a payout-shaped event table. */
export const parseWebhook = async ({ rawBody, headers = {} }) => {
  const secret = process.env.RAZORPAYX_WEBHOOK_SECRET;
  if (!secret) throw new AppError(503, "RAZORPAYX_WEBHOOK_SECRET is not configured");

  const signature = headers["x-razorpay-signature"];
  if (!signature) throw new AppError(400, "missing X-Razorpay-Signature header");
  if (!rawBody || !rawBody.length) throw new AppError(400, "missing request body");

  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  if (!timingSafeEqualHex(signature, expected)) {
    throw new AppError(400, "invalid webhook signature");
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new AppError(400, "webhook body is not valid JSON");
  }

  const entity = payload.payload?.payout?.entity ?? {};
  const providerPayoutId = entity.id ?? null;
  const status = entity.status;

  if (providerPayoutId && TERMINAL_STATUSES.has(status)) {
    return { providerPayoutId, status, failureReason: entity.status_details?.reason ?? null };
  }

  // In-flight event (queued/pending/initiated/processing) or one we don't act on — acknowledge
  // without touching a request, so RazorpayX does not retry it forever.
  return { providerPayoutId, status: "ignored", failureReason: null };
};
