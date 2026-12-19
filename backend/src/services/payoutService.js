import mongoose from "mongoose";
import WithdrawalRequest from "../models/WithdrawalRequest.js";
import PayoutMethod from "../models/PayoutMethod.js";
import PayoutPolicy from "../models/PayoutPolicy.js";
import PayoutSetting from "../models/PayoutSetting.js";
import { applyTransaction } from "./walletService.js";
import { getActiveProvider } from "./payoutMethodService.js";
import { getProvider } from "./payout/providers/index.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import appLogger from "../utils/appLogger.js";
import { notifyWithdrawalUpdate } from "./pushService.js";

const requirePolicy = async () =>
  PayoutPolicy.findOneAndUpdate(
    { singleton: "singleton" },
    {},
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  );

/** "N coins pay out ₹X" — the payout rate, falling back to the legacy per-coin value. */
export const payoutRateOf = (policy) =>
  policy?.payoutRate?.credits
    ? { credits: policy.payoutRate.credits, amountMinor: policy.payoutRate.amountMinor ?? 0 }
    : { credits: 1, amountMinor: policy?.creditToMinor ?? 0 };

/** The rate for readers outside this service (the Coins card shows it beside the buy rate). */
export const getPayoutRate = async () => payoutRateOf(await requirePolicy());

/** Rupee value of the coins at the payout rate, less the percentage fee (each to the paisa). */
const payoutMinorFor = (policy, credits) => {
  const rate = payoutRateOf(policy);
  const gross = Math.round((credits * rate.amountMinor) / rate.credits);
  return Math.max(0, gross - Math.round((gross * (policy.feePercent ?? 0)) / 100));
};

/** Both shapes: the rate, and the rounded per-coin value older app builds read. */
const rateFields = (policy) => {
  const rate = payoutRateOf(policy);
  return { payoutRate: rate, creditToMinor: Math.round(rate.amountMinor / rate.credits) };
};

export const getPolicy = async () => {
  const policy = await requirePolicy();
  const provider = await getActiveProvider().catch(() => null);
  return {
    minimumCredits: policy.minimumCredits,
    ...rateFields(policy),
    currency: policy.currency,
    feePercent: policy.feePercent ?? 0,
    available: Boolean(provider),
  };
};

const serialize = (req) => ({
  id: req._id.toString(),
  userId: req.userId?.toString?.() ?? String(req.userId),
  credits: req.credits,
  amountMinor: req.amountMinor,
  currency: req.currency,
  provider: req.provider,
  status: req.status,
  payoutMethodLabel: req.payoutMethodLabel,
  rejectionReason: req.rejectionReason ?? null,
  requestedAt: req.requestedAt,
  settledAt: req.settledAt ?? null,
});

export const createRequest = async (userId, { credits, payoutMethodId }) => {
  if (!Number.isInteger(credits) || credits <= 0) {
    throw new AppError(400, "credits must be a positive integer");
  }
  const policy = await requirePolicy();
  if (credits < policy.minimumCredits) {
    throw new AppError(400, `minimum withdrawal is ${policy.minimumCredits} credits`);
  }

  const method = await PayoutMethod.findOne({ _id: payoutMethodId, userId });
  if (!method) throw new AppError(404, "payout method not found");
  if (!method.verified) throw new AppError(409, "payout method is not verified");

  const provider = await getActiveProvider();
  const amountMinor = payoutMinorFor(policy, credits);
  const requestId = new mongoose.Types.ObjectId();

  const session = await mongoose.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      try {
        await applyTransaction(userId, "withdrawal_debit", -credits, requestId.toString(), session);
      } catch (err) {
        // applyTransaction's generic "insufficient balance" is 422 everywhere else in the app;
        // the withdrawal contract the client is built against specifically expects 402 for
        // this case (BACKEND_REQUIREMENTS.md Gap 1) — translate at this one call site rather
        // than changing applyTransaction's behavior for every other caller.
        if (err instanceof AppError && err.status === 422) {
          throw new AppError(402, "insufficient wallet balance");
        }
        throw err;
      }
      [created] = await WithdrawalRequest.create(
        [
          {
            _id: requestId,
            userId,
            credits,
            amountMinor,
            currency: policy.currency,
            payoutMethodId: method._id,
            payoutMethodLabel: method.label,
            provider: provider.name,
            status: "pending",
            idempotencyKey: requestId.toString(),
          },
        ],
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  return serialize(created);
};

export const listHistory = async (userId, { cursor, limit } = {}) => {
  const page = await paginate(WithdrawalRequest, { userId }, { cursor, limit: parseLimit(limit) });
  return { withdrawals: page.rows.map(serialize), nextCursor: page.nextCursor };
};

const STATUSES = ["pending", "processing", "paid", "rejected", "failed", "cancelled"];

export const listAdmin = async ({ cursor, limit, status } = {}) => {
  const filter = {};
  if (status !== undefined) {
    if (!STATUSES.includes(status)) {
      throw new AppError(400, `status must be one of: ${STATUSES.join(", ")}`);
    }
    filter.status = status;
  }
  const page = await paginate(WithdrawalRequest, filter, { cursor, limit: parseLimit(limit) });
  return { withdrawals: page.rows.map(serialize), nextCursor: page.nextCursor };
};

/** Approve = send: the one admin action that moves `pending` straight to the provider call
 * (or, for `manual`, straight into "an admin will move this money by hand now"). */
export const send = async (requestId, _adminId) => {
  const request = await WithdrawalRequest.findById(requestId);
  if (!request) throw new AppError(404, "withdrawal request not found");
  if (request.status !== "pending") {
    throw new AppError(409, `request is "${request.status}", not "pending"`);
  }

  const provider = getProvider(request.provider);
  if (!provider) throw new AppError(503, `unknown payout provider "${request.provider}"`);

  if (request.provider === "razorpayx") {
    const method = await PayoutMethod.findById(request.payoutMethodId);
    if (!method?.providerFundAccountId) {
      throw new AppError(409, "payout method has no linked razorpayx fund account");
    }
    const { providerPayoutId } = await provider.sendPayout({
      withdrawalId: request._id.toString(),
      fundAccountId: method.providerFundAccountId,
      amountMinor: request.amountMinor,
      currency: request.currency,
      idempotencyKey: request.idempotencyKey,
    });
    // A sendPayout failure throws before this update ever runs, so a failed send leaves the
    // request "pending" — nothing was sent, so it's simply retryable, no reconciliation needed.
    const updated = await WithdrawalRequest.findOneAndUpdate(
      { _id: request._id, status: "pending" },
      { status: "processing", providerPayoutId },
      { returnDocument: "after" }
    );
    if (!updated) throw new AppError(409, "request was already sent by a concurrent request");
    return serialize(updated);
  }

  const updated = await WithdrawalRequest.findOneAndUpdate(
    { _id: request._id, status: "pending" },
    { status: "processing" },
    { returnDocument: "after" }
  );
  if (!updated) throw new AppError(409, "request was already sent by a concurrent request");
  return serialize(updated);
};

export const markManualPaid = async (requestId, _adminId) => {
  const request = await WithdrawalRequest.findById(requestId);
  if (!request) throw new AppError(404, "withdrawal request not found");
  if (request.provider !== "manual") throw new AppError(400, "not a manual-provider request");
  if (request.status !== "processing") {
    throw new AppError(409, `request is "${request.status}", not "processing"`);
  }
  const updated = await WithdrawalRequest.findOneAndUpdate(
    { _id: request._id, status: "processing" },
    { status: "paid", settledAt: new Date() },
    { returnDocument: "after" }
  );
  if (!updated) throw new AppError(409, "request was already settled");
  notifyWithdrawalUpdate(updated);
  return serialize(updated);
};

export const reject = async (requestId, _adminId, reason) => {
  if (!reason || !reason.trim()) throw new AppError(400, "reason is required");

  const request = await WithdrawalRequest.findById(requestId);
  if (!request) throw new AppError(404, "withdrawal request not found");
  if (request.status !== "pending") {
    throw new AppError(409, `request is "${request.status}", not "pending" — cannot reject`);
  }

  const session = await mongoose.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const claimed = await WithdrawalRequest.findOneAndUpdate(
        { _id: request._id, status: "pending" },
        { status: "rejected", rejectionReason: reason.trim(), settledAt: new Date() },
        { session, returnDocument: "after" }
      );
      if (!claimed) throw new AppError(409, "request was already acted on");
      await applyTransaction(request.userId, "withdrawal_refund", request.credits, request._id.toString(), session);
      updated = claimed;
    });
  } finally {
    await session.endSession();
  }
  notifyWithdrawalUpdate(updated);
  return serialize(updated);
};

/** Shared idempotent core: the first caller to land a `processing -> terminal` transition wins;
 * a replayed webhook or a racing reconcile poll is a safe no-op. `processed` maps to "paid" (no
 * wallet movement — the hold already represents genuinely spent credits); `reversed` maps to
 * "failed" (refunds, same as an outright failure) since RazorpayX can reverse a payout it
 * already reported as processed. */
export const applyTerminalOutcome = async (requestId, { status, providerPayoutId, failureReason }) => {
  const terminalStatus =
    status === "processed" ? "paid" : status === "reversed" ? "failed" : status;
  if (!["paid", "failed", "rejected"].includes(terminalStatus)) {
    return { credited: false, request: null };
  }

  const update = { status: terminalStatus, settledAt: new Date() };
  if (providerPayoutId) update.providerPayoutId = providerPayoutId;
  if (failureReason) update.rejectionReason = failureReason;

  if (terminalStatus === "paid") {
    const claimed = await WithdrawalRequest.findOneAndUpdate(
      { _id: requestId, status: "processing" },
      update,
      { returnDocument: "after" }
    );
    if (claimed) notifyWithdrawalUpdate(claimed);
    return { credited: false, request: claimed ? serialize(claimed) : null };
  }

  const session = await mongoose.startSession();
  let claimed;
  try {
    await session.withTransaction(async () => {
      claimed = await WithdrawalRequest.findOneAndUpdate(
        { _id: requestId, status: "processing" },
        update,
        { session, returnDocument: "after" }
      );
      if (claimed) {
        await applyTransaction(claimed.userId, "withdrawal_refund", claimed.credits, claimed._id.toString(), session);
      }
    });
  } finally {
    await session.endSession();
  }

  if (!claimed) {
    appLogger.info(`Ignored duplicate terminal outcome for withdrawal ${requestId}`, "PAYOUT");
    return { credited: false, request: null };
  }
  // After the commit and not awaited — the only-once transition above is what makes this fire
  // exactly once per request, even under a replayed webhook.
  notifyWithdrawalUpdate(claimed);
  return { credited: true, request: serialize(claimed) };
};

/** The "webhook never arrives" escape hatch — admin-triggered, polls RazorpayX's own fetch
 * rather than only waiting on the webhook. A no-op if RazorpayX still reports it in-flight. */
export const reconcile = async (requestId, _adminId) => {
  const request = await WithdrawalRequest.findById(requestId);
  if (!request) throw new AppError(404, "withdrawal request not found");
  if (request.provider !== "razorpayx") throw new AppError(400, "reconcile only applies to razorpayx requests");
  if (request.status !== "processing") {
    throw new AppError(409, `request is "${request.status}", not "processing"`);
  }
  if (!request.providerPayoutId) throw new AppError(409, "request has no provider payout id yet");

  const provider = getProvider("razorpayx");
  const { status, failureReason } = await provider.fetchPayout({ providerPayoutId: request.providerPayoutId });
  const { request: updated } = await applyTerminalOutcome(requestId, {
    status,
    providerPayoutId: request.providerPayoutId,
    failureReason,
  });
  return updated ?? serialize(request);
};

export const handleWebhook = async (payload, { rawBody, headers } = {}) => {
  const provider = getProvider("razorpayx");
  if (!provider) throw new AppError(503, "razorpayx provider not available");
  const { providerPayoutId, status, failureReason } = await provider.parseWebhook({ rawBody, headers });

  if (status === "ignored" || !providerPayoutId) {
    return { credited: false, request: null };
  }

  const request = await WithdrawalRequest.findOne({ provider: "razorpayx", providerPayoutId });
  if (!request) {
    appLogger.warn(`RazorpayX webhook for unknown payout ${providerPayoutId}`, "PAYOUT");
    return { credited: false, request: null };
  }

  return applyTerminalOutcome(request._id, { status, providerPayoutId, failureReason });
};

// ── Admin settings ──────────────────────────────────────────────────────

export const getSettings = async () => {
  const setting = await PayoutSetting.findOneAndUpdate(
    { singleton: "singleton" },
    {},
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  );
  return {
    provider: setting.provider,
    availableProviders: ["manual", "razorpayx"].filter((n) => getProvider(n)?.isConfigured()),
  };
};

export const setProvider = async (provider, adminId) => {
  if (!["manual", "razorpayx"].includes(provider)) {
    throw new AppError(400, 'provider must be "manual" or "razorpayx"');
  }
  const p = getProvider(provider);
  if (!p?.isConfigured()) throw new AppError(422, `cannot switch to ${provider} — it is not configured`);
  const setting = await PayoutSetting.findOneAndUpdate(
    { singleton: "singleton" },
    { provider, updatedBy: adminId ?? null },
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  );
  return { provider: setting.provider };
};

export const getPolicySettings = async () => {
  const policy = await requirePolicy();
  return {
    minimumCredits: policy.minimumCredits,
    ...rateFields(policy),
    currency: policy.currency,
    feePercent: policy.feePercent ?? 0,
  };
};

export const setPolicy = async (updates, adminId) => {
  const { minimumCredits, creditToMinor, payoutRate, feePercent } = updates;
  // What a creator is paid is independent of what users pay (TopupCatalog.purchaseRate), so
  // each is set on its own. `payoutRate` ("N coins = ₹X") is the real setting; a bare
  // `creditToMinor` is still accepted as "1 coin = that many paise".
  if (payoutRate !== undefined) {
    if (!payoutRate || typeof payoutRate !== "object") {
      throw new AppError(400, "payoutRate must be { credits, amountMinor }");
    }
    if (!Number.isInteger(payoutRate.credits) || payoutRate.credits < 1 || payoutRate.credits > 1_000_000) {
      throw new AppError(400, "payoutRate.credits must be a whole number of coins from 1 to 1000000");
    }
    if (!Number.isInteger(payoutRate.amountMinor) || payoutRate.amountMinor < 0 || payoutRate.amountMinor > 100_000_00) {
      throw new AppError(400, "payoutRate.amountMinor must be whole paise from 0 to 10000000");
    }
  }
  if (
    feePercent !== undefined &&
    (typeof feePercent !== "number" ||
      !Number.isFinite(feePercent) ||
      feePercent < 0 ||
      feePercent > 100 ||
      Math.round(feePercent * 100) !== feePercent * 100)
  ) {
    throw new AppError(400, "feePercent must be a percent from 0 to 100, with at most two decimals");
  }
  for (const [key, value] of Object.entries({ minimumCredits, creditToMinor })) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      throw new AppError(400, `${key} must be a non-negative integer`);
    }
  }
  const set = { updatedBy: adminId ?? null };
  if (minimumCredits !== undefined) set.minimumCredits = minimumCredits;
  const nextRate = payoutRate ?? (creditToMinor !== undefined ? { credits: 1, amountMinor: creditToMinor } : null);
  if (nextRate) {
    set.payoutRate = { credits: nextRate.credits, amountMinor: nextRate.amountMinor };
    set.creditToMinor = Math.round(nextRate.amountMinor / nextRate.credits);
  }
  if (feePercent !== undefined) set.feePercent = feePercent;

  await PayoutPolicy.findOneAndUpdate(
    { singleton: "singleton" },
    set,
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" }
  );
  return getPolicySettings();
};
