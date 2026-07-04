import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import http from "node:http";
import swaggerUi from "swagger-ui-express";

import swaggerSpec from "./config/swagger.js";
import { loadSecrets } from "./config/secrets.js";
import { connectDB } from "./config/database.js";
import appLogger from "./utils/appLogger.js";
import { asciiLogger } from "./utils/asciiLogger.js";
import apiRoutes from "./routes/index.js";
import seedRoutes from "./routes/seed.route.js";
import { initRealtime } from "./realtime/index.js";
import { reconcileStaleCalls } from "./services/callReconciliationService.js";

const startServer = async () => {
  // Load environment variables from .env file
  dotenv.config();

  // Load secrets from AWS Secrets Manager if in production
  await loadSecrets();

  // Display the ASCII banner
  await asciiLogger();

  const app = express();
  const PORT = process.env.PORT || 3000;

  // --- Middlewares ---
  app.use(cors());
  app.use(express.json());

  // --- API Documentation ---
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

  // --- API Routes ---
  app.use("/api", apiRoutes);

  // --- Dev-only seed tooling ---
  if (process.env.NODE_ENV !== "production") {
    app.use("/api/seed", seedRoutes);
  }

  // --- Root Endpoint ---
  app.get("/", (req, res) => {
    res.json({ message: `Welcome to the backend API! ✨` });
  });

  // --- Global Error Handler ---
  app.use((err, req, res, next) => {
    appLogger.error('Unhandled Error', 'SERVER', err);
    res.status(err.status || 500).json({
      error: {
        message: err.message || "Internal Server Error",
        ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
      },
    });
  });

  const httpServer = http.createServer(app);
  initRealtime(httpServer);

  // --- Connect DB, Reconcile Stale State, and Start Server ---
  try {
    await connectDB();

    const { missedRinging, endedOngoing } = await reconcileStaleCalls();
    if (missedRinging || endedOngoing) {
      appLogger.info(
        `Reconciled stale calls on startup: ${missedRinging} marked missed, ${endedOngoing} marked ended`,
        'SERVER'
      );
    }

    httpServer.listen(PORT, () => {
      appLogger.info(`Server listening on http://localhost:${PORT}`, 'SERVER');
      appLogger.info(`API documentation available at http://localhost:${PORT}/api-docs`, 'SERVER');
    });
  } catch (err) {
    appLogger.error("Failed to start server", 'SERVER', err);
    process.exit(1);
  }
};

startServer();
