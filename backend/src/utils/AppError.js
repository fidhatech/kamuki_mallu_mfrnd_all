export class AppError extends Error {
  /**
   * `code` is an optional machine-readable reason (e.g. "WRONG_PASSWORD") for a client that
   * needs to tell failures apart; `details` rides along in the response for it to render.
   */
  constructor(status, message, code, details) {
    super(message);
    this.name = "AppError";
    this.status = status;
    if (code) this.code = code;
    if (details) this.details = details;
  }
}
