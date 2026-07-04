import express from "express";
import helloRouter from "./hello.route.js";
import authRouter from "./auth.route.js";

const router = express.Router();

router.use("/hello", helloRouter);
router.use("/auth", authRouter);

export default router;
