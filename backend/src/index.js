import dotenv from "dotenv";
import http from "node:http";

import { createApp } from "./app.js";
import { loadSecrets } from "./config/secrets.js";
import { connectDB } from "./config/database.js";
import {
  ensureUserIndexes,
  ensureWalletTransactionIndexes,
  ensurePayoutIndexes,
  ensurePushIndexes,
  ensureBonusClaimIndexes,
} from "./config/indexes.js";
import {
  expireLapsedSubscriptions,
  notifyExpiringSubscriptions,
} from "./services/subscriptionService.js";
import { migrateAdminPricing, migrateCallAvailability, migrateMemberApps, migrateProviderPricing } from "./config/migrations.js";
import appLogger from "./utils/appLogger.js";
import { asciiLogger } from "./utils/asciiLogger.js";
import { initRealtime } from "./realtime/index.js";
import {
  reconcileStaleCalls,
  reconcileStaleChatSessions,
} from "./services/callReconciliationService.js";
import { bootstrapAdmin } from "./services/authService.js";
import { markInterruptedGrants } from "./services/bonusService.js";

const startServer = async () => {
  // Load environment variables from .env file
  dotenv.config();

  // Load secrets from AWS Secrets Manager if in production
  await loadSecrets();

  // Display the ASCII banner
  await asciiLogger();

  const app = createApp();
  const PORT = process.env.PORT || 3000;

  const httpServer = http.createServer(app);
  initRealtime(httpServer);

  // --- Connect DB, Migrate Indexes, Bootstrap Admin, Reconcile, Listen ---
  try {
    await connectDB();

    // Must run before anything writes a User: Phase 4 replaced the unique email index
    // with partial indexes on email and phone, and Mongo will not alter one in place.
    await ensureUserIndexes();

    // Drops the now-removed dead `walletId` index and builds the new `type`-inclusive
    // compound indexes on any database that already has this collection — see
    // config/indexes.js for why this can't just rely on Mongoose's default autoIndex.
    await ensureWalletTransactionIndexes();

    // Indexes the new payout collections for their actual query shape (status filter + cursor
    // pagination) from day one, per the same discipline the previous migration was added for.
    await ensurePayoutIndexes();

    // The unique token index is what keeps device registration idempotent.
    await ensurePushIndexes();

    // The unique identity index is what stops a re-registration being paid a second welcome bonus.
    await ensureBonusClaimIndexes();

    // Phase 5 moved the creator's flat rates into pricing.*. Must run before anything reads
    // a profile, or a pre-Phase-5 creator's rates read back as 0 and their calls go free.
    await migrateProviderPricing();
    // Admin-set pricing: point every non-overridden creator at the platform price.
    await migrateAdminPricing();
    await migrateCallAvailability();
    // Member accounts are per-app now; label the ones from before so they can still sign in.
    await migrateMemberApps();

    const bootstrap = await bootstrapAdmin();
    if (bootstrap.created) {
      appLogger.info(`Bootstrapped first admin account: ${bootstrap.email}`, "SERVER");
    }

    const { missedRinging, endedOngoing } = await reconcileStaleCalls();
    if (missedRinging || endedOngoing) {
      appLogger.info(
        `Reconciled stale calls on startup: ${missedRinging} marked missed, ${endedOngoing} marked ended`,
        "SERVER"
      );
    }

    const interruptedGrants = await markInterruptedGrants();
    if (interruptedGrants) {
      appLogger.info(`Marked ${interruptedGrants} coin grant(s) interrupted; resume them from the console`, "SERVER");
    }

    const { endedChatSessions } = await reconcileStaleChatSessions();
    if (endedChatSessions) {
      appLogger.info(
        `Reconciled ${endedChatSessions} stale chat session(s) on startup`,
        "SERVER"
      );
    }

    // The only platform-wide periodic job: relabel lapsed subscriptions and push the
    // expiring-soon warning. Hourly rather than daily so a 24h warning lands roughly 24h out,
    // not anywhere from 0 to 24. Both halves are idempotent, so a restart re-running it is
    // harmless. ponytail: in-process timer, runs on every instance — the claim in
    // notifyExpiringSubscriptions keeps that correct; move to a real scheduler if jobs multiply.
    const runSubscriptionSweep = async () => {
      try {
        await expireLapsedSubscriptions();
        const notified = await notifyExpiringSubscriptions();
        if (notified) appLogger.info(`Sent ${notified} subscription-expiring push(es)`, "SWEEP");
      } catch (err) {
        appLogger.error("Subscription sweep failed", "SWEEP", err);
      }
    };
    runSubscriptionSweep();
    setInterval(
      runSubscriptionSweep,
      Number(process.env.SUBSCRIPTION_SWEEP_INTERVAL_MS) || 60 * 60 * 1000
    ).unref();

    httpServer.listen(PORT, () => {
      appLogger.info(`Server listening on http://localhost:${PORT}`, "SERVER");
      appLogger.info(`API documentation available at http://localhost:${PORT}/api-docs`, "SERVER");
      appLogger.info(`Admin panel available at http://localhost:${PORT}/admin`, "SERVER");
    });
  } catch (err) {
    appLogger.error("Failed to start server", "SERVER", err);
    process.exit(1);
  }
};

startServer();
