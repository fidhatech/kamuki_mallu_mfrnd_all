/// Feature switches for capabilities the product needs but the backend has
/// not shipped yet, plus the few product constants the client is allowed to
/// know about.
///
/// Every flag here maps to a numbered gap in `BACKEND_REQUIREMENTS.md`. When
/// an endpoint lands, flip the flag — the screens behind it are already
/// written and wired.
class AppConfig {
  AppConfig._();

  // ── Gaps the backend has not filled ─────────────────────────────────

  /// Gap 1 (resolved) — creator payouts, backed by RazorpayX Payouts or a
  /// manual admin transfer. `GET/POST /api/provider/me/withdrawals` and the
  /// payout-method routes exist; [WithdrawView] and
  /// [AddPayoutMethodView] are wired against them.
  static const bool withdrawalsEnabled = true;

  /// Gap 2 — who owns the rate card. Today a creator sets their own prices
  /// (`PATCH /api/provider/me/pricing`). The product wants admin-set rates.
  /// When the admin becomes the owner, flip this to `false`: the pricing
  /// screen turns read-only and explains who sets the numbers, instead of
  /// letting a creator type a value the server will start ignoring.
  static const bool creatorCanEditPricing = true;

  /// Gap 3 — voice chat rooms. No endpoints, no socket namespace.
  static const bool voiceRoomsEnabled = false;

  /// Gap 4 — the AI companion. No endpoints.
  static const bool aiCompanionEnabled = false;

  /// Gap 10 (resolved) — call history. `GET /api/calls` and
  /// `GET /api/calls/{id}` now exist; [CallHistoryController] and
  /// [CallHistoryView] are wired against them. Left as a flag, flipped to
  /// `true`, rather than deleted outright — the pattern every other gap in
  /// this file follows, and it keeps a single place to flip back if this
  /// backend build is ever fronted by an older server.
  static const bool callHistoryEndpointExists = true;

  /// Gap 9 (resolved) — push notifications. `POST/DELETE /api/devices` exist
  /// and the backend pushes calls, chat, subscriptions, withdrawals and new
  /// posts. This flag only says the build *tries* push; whether it actually
  /// works on this phone (google-services.json present, permission granted,
  /// device registered) is `PushService.instance.active`, and that is what
  /// the "keep the app open" warnings read.
  static const bool pushNotificationsEnabled = true;

  // ── Product constants the client may rely on ────────────────────────

  /// Server-side billing interval (`BILLING_TICK_MS`). The client never runs
  /// its own billing timer — this is used only to label the live estimate and
  /// to size the "next charge in…" countdown.
  static const Duration billingInterval = Duration(seconds: 60);

  /// Server-side ring timeout (`RING_TIMEOUT_MS`). Display only.
  static const Duration ringTimeout = Duration(seconds: 30);

  /// Server-side chat idle timeout (`CHAT_IDLE_TIMEOUT_MS`). We warn the user
  /// [idleWarningLead] before it fires rather than letting a session vanish.
  static const Duration chatIdleTimeout = Duration(minutes: 3);
  static const Duration idleWarningLead = Duration(seconds: 30);

  /// Chat attachments are deleted 24h after upload.
  static const Duration attachmentLifetime = Duration(hours: 24);

  /// How long we poll `GET /api/wallet` after a top-up before telling the
  /// user it is taking a while. Credits arrive by webhook, not by the SDK
  /// callback, so the two can land in either order.
  static const Duration topupPollWindow = Duration(seconds: 12);
  static const Duration topupPollInterval = Duration(seconds: 2);

  /// Default page size for every cursor-paginated list.
  static const int pageSize = 20;
}
