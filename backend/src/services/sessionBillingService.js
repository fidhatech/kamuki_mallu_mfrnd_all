import mongoose from "mongoose";
import Wallet from "../models/Wallet.js";
import { applyTransaction } from "./walletService.js";
import { splitCharge } from "./platformPricingService.js";
import { AppError } from "../utils/AppError.js";
import appLogger from "../utils/appLogger.js";

// Block billing for any timed session — a call or a chat. Both are the same problem: debit
// the payer and credit the payee inside one transaction, force-end when the wallet runs dry.
// The admin prices each stream per block of N seconds (a minute by default), and each block
// is PREPAID as it starts — so a long block (an hour) can never be used for free by hanging
// up just before it ends, and a session the wallet can't cover never gets going. Keeping two
// copies of this is how a platform ends up billing correctly for one feature and not the other.
//
// Requires a Mongo replica set: the debit and credit run in a transaction, and on a
// standalone mongod every tick throws, is logged, and the session continues UNBILLED.

const sessions = new Map();

// BILLING_TICK_MS shortens every block for tests and local runs. Never honoured in
// production, where it would silently override the block length the admin chose.
const tickIntervalMs = (blockSeconds) =>
  (process.env.NODE_ENV !== "production" && Number(process.env.BILLING_TICK_MS)) || blockSeconds * 1000;

const billOneBlock = async (sessionId) => {
  const entry = sessions.get(sessionId);
  if (!entry || entry.settling) return;
  entry.settling = true;

  const { sessionType, payerId, payeeId, rate, commissionPct } = entry;
  // The payer pays the full rate; the creator is credited what's left after the platform's
  // cut. The difference stays out of every wallet — it is the platform's revenue.
  const { creator: payeeCredit } = splitCharge(rate, commissionPct);
  const dbSession = await mongoose.startSession();
  let insufficientBalance = false;

  try {
    await dbSession.withTransaction(async () => {
      await applyTransaction(payerId, `${sessionType}_debit`, -rate, sessionId, dbSession);
      // A 100% commission leaves nothing to credit, and applyTransaction rejects a zero amount.
      if (payeeCredit > 0) {
        await applyTransaction(payeeId, `${sessionType}_credit`, payeeCredit, sessionId, dbSession);
      }
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 422) {
      insufficientBalance = true;
    } else {
      // Anything else — a dropped connection, a standalone mongod with no transaction
      // support — is an infrastructure fault, not the payer running out. Ending the
      // session here would drop live calls on a transient blip, so log and let it ride.
      await dbSession.endSession();
      entry.settling = false;
      appLogger.error(`Billing tick failed for ${sessionType} ${sessionId}`, "BILLING", err);
      return;
    }
  }

  await dbSession.endSession();

  if (insufficientBalance) {
    // Stop before the callback: the callback ends the session, and a second tick must not
    // fire in between. The refused block is refused whole — no partial charge.
    stopBilling(sessionId);
    try {
      await entry.onInsufficientBalance?.();
    } catch (err) {
      appLogger.error(`onInsufficientBalance failed for ${sessionId}`, "BILLING", err);
    }
    return;
  }

  try {
    // The session may have ended while the transaction was in flight. The money is already
    // moved and correctly so — the block had started — but there is nobody to notify.
    if (!sessions.has(sessionId)) return;

    const wallet = await Wallet.findOne({ userId: payerId });
    await entry.onTick?.({ payerBalance: wallet ? wallet.balance : 0 });
  } catch (err) {
    appLogger.error(`onTick failed for ${sessionId}`, "BILLING", err);
  } finally {
    // Cleared only once the tick is fully settled, notification included. Clearing it any
    // earlier lets the next interval fire while this one is still reporting, which
    // double-bills a slow tick and makes the emitted minute count race the ledger.
    entry.settling = false;
  }
};

/**
 * Begin billing a session: the first block is charged now, then one more every block.
 *
 * Returns false and starts nothing when the rate is 0 — a free call or a free chat runs
 * with no billing machinery at all, which is the same rule Phase 3 applied to free calls.
 */
export const startBilling = ({
  sessionId,
  sessionType,
  payerId,
  payeeId,
  rate,
  blockSeconds = 60,
  commissionPct = 0,
  onTick,
  onInsufficientBalance,
  tickMs,
}) => {
  if (!(rate > 0)) return false;
  if (sessions.has(sessionId)) return false;

  const entry = {
    sessionType,
    payerId,
    payeeId,
    rate,
    commissionPct,
    onTick,
    onInsufficientBalance,
    settling: false,
  };
  sessions.set(sessionId, entry);

  entry.handle = setInterval(() => billOneBlock(sessionId), tickMs || tickIntervalMs(blockSeconds));
  billOneBlock(sessionId);

  return true;
};

export const stopBilling = (sessionId) => {
  const entry = sessions.get(sessionId);
  if (!entry) return false;
  clearInterval(entry.handle);
  sessions.delete(sessionId);
  return true;
};

export const isBilling = (sessionId) => sessions.has(sessionId);

/** Test hook — drops every timer without touching the database. */
export const clearAllBilling = () => {
  for (const entry of sessions.values()) clearInterval(entry.handle);
  sessions.clear();
};
