import express from "express";
import helloRouter from "./hello.route.js";
import authRouter from "./auth.route.js";
import providerRouter from "./provider.route.js";
import providersRouter from "./providers.route.js";
import turnRouter from "./turn.route.js";
import walletRouter from "./wallet.route.js";
import adminRouter from "./admin.route.js";
import adminPayoutsRouter from "./adminPayouts.route.js";
import webhooksRouter from "./webhooks.route.js";
import mediaRouter from "./media.route.js";
import subscriptionRouter from "./subscription.route.js";
import contentRouter from "./content.route.js";
import creatorsRouter from "./creators.route.js";
import blockRouter from "./block.route.js";
import chatRouter from "./chat.route.js";
import callsRouter from "./calls.route.js";

const router = express.Router();

router.use("/hello", helloRouter);
router.use("/auth", authRouter);
router.use("/provider", providerRouter);
router.use("/providers", providersRouter);
router.use("/turn-credentials", turnRouter);
router.use("/wallet", walletRouter);
router.use("/admin", adminRouter);
router.use("/admin", adminPayoutsRouter);
router.use("/webhooks", webhooksRouter);
router.use("/media", mediaRouter);
router.use("/subscriptions", subscriptionRouter);
router.use("/content", contentRouter);
router.use("/creators", creatorsRouter);
router.use("/blocks", blockRouter);
router.use("/chat", chatRouter);
router.use("/calls", callsRouter);

export default router;
