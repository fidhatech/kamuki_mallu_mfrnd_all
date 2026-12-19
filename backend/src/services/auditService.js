import AuthAuditLog from "../models/AuthAuditLog.js";
import appLogger from "../utils/appLogger.js";

// Audit writes must never break the request they describe: a failed log line is worth a
// warning, not a 500 on someone's login.
export const audit = async ({ action, actorId = null, phone, meta, ip }) => {
  try {
    await AuthAuditLog.create({ action, actorId, phone, meta, ip });
  } catch (err) {
    appLogger.warn(`Failed to write audit log for '${action}': ${err.message}`, "AUDIT");
  }
};

export const clientIp = (req) =>
  (req.headers["x-forwarded-for"] ?? "").toString().split(",")[0].trim() ||
  req.socket?.remoteAddress ||
  null;
