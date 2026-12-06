import { verifyToken } from "../services/authService.js";
import { AppError } from "../utils/AppError.js";
import { readSessionCookie } from "../utils/authCookie.js";
import { parseClientApp, tokenAllowedInApp } from "../utils/clientApp.js";

/** A Bearer header wins when present; otherwise the admin console's HttpOnly session cookie. */
export const requireAuth = (req, res, next) => {
  const header = req.headers.authorization || "";
  const [scheme, bearer] = header.split(" ");
  const token = scheme === "Bearer" && bearer ? bearer : readSessionCookie(req);

  if (!token) {
    return next(new AppError(401, "missing or invalid authorization header"));
  }

  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    return next(new AppError(401, "invalid or expired token"));
  }
  // A member account belongs to one app; its token is refused in the others.
  if (!tokenAllowedInApp(payload, parseClientApp(req.headers["x-app"]))) {
    return next(new AppError(401, "this account belongs to another app", "WRONG_APP"));
  }
  req.user = { id: payload.sub, role: payload.role };
  next();
};

export const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new AppError(403, "forbidden"));
    }
    next();
  };
