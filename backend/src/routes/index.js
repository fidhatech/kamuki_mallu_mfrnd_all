import express from "express";
import helloRouter from "./hello.route.js";
import authRouter from "./auth.route.js";
import providerRouter from "./provider.route.js";
import providersRouter from "./providers.route.js";

const router = express.Router();

router.use("/hello", helloRouter);
router.use("/auth", authRouter);
router.use("/provider", providerRouter);
router.use("/providers", providersRouter);

export default router;
