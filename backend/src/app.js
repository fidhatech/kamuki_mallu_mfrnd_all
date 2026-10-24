import express from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import swaggerUi from "swagger-ui-express";
import mongoose from "mongoose";

import swaggerSpec from "./config/swagger.js";
import appLogger from "./utils/appLogger.js";
import apiRoutes from "./routes/index.js";
import seedRoutes from "./routes/seed.route.js";
import downloadRoutes from "./routes/download.route.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Build the Express app. Extracted from index.js so tests can mount it with supertest
 * without starting a listener, connecting to Mongo, or booting the realtime server.
 */
export const createApp = () => {
  const app = express();

  app.use(cors());
  // `verify` stashes the exact bytes received alongside the parsed body. Needed so
  // payment-provider webhook signatures (razorpay.js) can be checked against what was
  // actually sent — a re-serialized JSON.stringify of req.body can differ byte-for-byte
  // (key order, whitespace) from what the provider signed.
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  // Admin panel: a single static page, no build step.
  app.use("/admin", express.static(path.join(__dirname, "..", "public", "admin")));
  // Public legal pages the app stores link to (privacy policy, account deletion and
  // child safety standards URLs).
  app.use("/privacy", express.static(path.join(__dirname, "..", "public", "privacy")));
  app.use("/delete-account", express.static(path.join(__dirname, "..", "public", "delete-account")));
  app.use("/child-safety", express.static(path.join(__dirname, "..", "public", "child-safety")));

  // Ad "Download" link: sends each phone to its app store (see appLinkService).
  app.use("/download", downloadRoutes);

  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

  app.use("/api", apiRoutes);

  // Dev-only seed tooling — the router simply isn't mounted in production, so these
  // paths 404 rather than being reachable-but-blocked.
  if (process.env.NODE_ENV !== "production") {
    app.use("/api/seed", seedRoutes);
  }

  // Status page and deploy health check (infra/deploy/deploy.sh curls it and rolls back on a
  // non-2xx), so it reports 503 when Mongo is unreachable rather than a cheerful 200.
  // REVISION is written into the build by infra/deploy/package.sh; absent in local dev.
  let release = null;
  try {
    release = fs.readFileSync(path.join(__dirname, "../../REVISION"), "utf8").trim();
  } catch {
    // not a packaged build
  }
  const DB_STATES = ["disconnected", "connected", "connecting", "disconnecting"];
  app.get("/", (req, res) => {
    const database = DB_STATES[mongoose.connection.readyState] ?? "unknown";
    const ok = database === "connected";
    res.status(ok ? 200 : 503).json({
      status: ok ? "ok" : "degraded",
      message: ok
        ? "Fidha backend is online and all systems are operational."
        : "Fidha backend is up but cannot reach its database.",
      database,
      uptimeSeconds: Math.round(process.uptime()),
      release,
      docs: "/api-docs",
      time: new Date().toISOString(),
    });
  });

  // Global error handler. Express 5 forwards rejected async handlers here automatically.
  app.use((err, req, res, _next) => {
    const status = err.status || 500;

    // A 4xx is the caller's mistake, not a server fault. Logging those at error level with a
    // stack trace buries real incidents under a flood of wrong-OTP and validation noise.
    if (status >= 500) {
      appLogger.error(`${req.method} ${req.originalUrl} failed`, "SERVER", err);
    } else {
      appLogger.warn(`${req.method} ${req.originalUrl} -> ${status}: ${err.message}`, "SERVER");
    }

    res.status(status).json({
      error: {
        message: err.message || "Internal Server Error",
        ...(err.code && { code: err.code }),
        ...(err.details && { details: err.details }),
        ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
      },
    });
  });

  return app;
};

export default createApp;
