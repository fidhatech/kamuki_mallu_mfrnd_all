import express from "express";
import { downloadController } from "../controllers/download.controller.js";
const router = express.Router();

// Mounted at /download, outside /api: this is the link that goes into ads, not a JSON
// endpoint. /download is the member app, /download/host the creator app.
router.get("/", downloadController);
router.get("/:app", downloadController);
export default router;
