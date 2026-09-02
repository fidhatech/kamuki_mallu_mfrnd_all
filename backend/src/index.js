import dotenv from "dotenv";
import http from "node:http";

import { createApp } from "./app.js";
import { loadSecrets } from "./config/secrets.js";
import { connectDB } from "./config/database.js";
import { ensureUserIndexes } from "./config/indexes.js";
import appLogger from "./utils/appLogger.js";
import { asciiLogger } from "./utils/asciiLogger.js";
import { initRealtime } from "./realtime/index.js";
import { reconcileStaleCalls } from "./services/callReconciliationService.js";
import { bootstrapAdmin } from "./services/authService.js";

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
