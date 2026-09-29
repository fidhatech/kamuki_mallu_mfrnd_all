import { verifyToken } from "../services/authService.js";
import { AppError } from "../utils/AppError.js";
import { readSessionCookie } from "../utils/authCookie.js";

/** A Bearer header wins when present; otherwise the admin console's HttpOnly session cookie. */
export const requireAuth = (req, res, next) => {
  const header = req.headers.authorization || "";
  const [scheme, bearer] = header.split(" ");
  const token = scheme === "Bearer" && bearer ? bearer : readSessionCookie(req);

  if (!token) {
    return next(new AppError(401, "missing or invalid authorization header"));
  }

  try {
    const payload = verifyToken(token);
    req.user = { id: payload.sub, role: payload.role };
    next();
  } catch {
    next(new AppError(401, "invalid or expired token"));
  }
};

export const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new AppError(403, "forbidden"));
    }
    next();
  };
