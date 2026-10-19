/// Central place for backend endpoints. Change [baseUrl] to point the whole
/// app at a different environment.
///
/// Paths that take an id are exposed as functions so no caller ever
/// string-concatenates a route by hand.
class ApiConstants {
  ApiConstants._();

  /// Root of the Mallu Frnd backend.
  /// The AWS production stack (infra/aws), the same backend the admin console
  /// and CI/CD deploy to. The earlier Render host stopped answering.
  static const String baseUrl = 'https://13-207-173-124.sslip.io';
  // For manual local testing, swap in the host's local dev backend via the
  // Android emulator's loopback alias. Note this is cleartext, so it needs a
  // debug-only network-security exemption on API 28+.
  // static const String baseUrl = 'http://10.0.2.2:5000';

  // ── Auth — phone + one-time code ────────────────────────────────────
  // There is no register/login endpoint for mobile: `/api/auth/login` is
  // admin-only (email + password) and the app must never call it or any
  // `/api/admin/*` route.
  static const String otpRequest = '/api/auth/otp/request';
  static const String otpVerify = '/api/auth/otp/verify';
  static const String otpResend = '/api/auth/otp/resend';
  static const String otpChannels = '/api/auth/otp/channels';
  static const String googleSignIn = '/api/auth/google';
  static const String appleSignIn = '/api/auth/apple';
  static const String signupComplete = '/api/auth/signup/complete';
  static const String me = '/api/auth/me';

  // ── Wallet ──────────────────────────────────────────────────────────
  static const String wallet = '/api/wallet';
  static const String topupPackages = '/api/wallet/topup/packages';
  static const String topupConfig = '/api/wallet/topup/config';
  static const String topupOrder = '/api/wallet/topup/order';
  static const String topupVerify = '/api/wallet/topup/verify';
  static const String topupOrders = '/api/wallet/topup/orders';
  static String topupSync(String orderId) => '/api/wallet/topup/orders/$orderId/sync';

  // ── Calling ─────────────────────────────────────────────────────────
  // `/api/providers` still exists server-side but the app no longer uses it:
  // it carries only a name, two rates and an online flag, and every screen
  // needs the access verdicts that only `/api/creators` returns.
  static const String turnCredentials = '/api/turn-credentials';
  static const String calls = '/api/calls';
  static String call(String id) => '/api/calls/$id';
  // Decline without a socket — the Decline button on an incoming-call notification.
  static String callReject(String id) => '/api/calls/$id/reject';

  // ── Discovery / creator profiles ────────────────────────────────────
  static const String creators = '/api/creators';
  static String creator(String id) => '/api/creators/$id';
  static String creatorContent(String id) => '/api/creators/$id/content';

  // ── The creator's own console ───────────────────────────────────────
  static const String providerMe = '/api/provider/me';
  static const String providerAccess = '/api/provider/me/access';
  static const String providerAvailability = '/api/provider/me/availability';
  static const String providerCompleteOnboarding =
      '/api/provider/me/complete-onboarding';
  static const String providerVerification = '/api/provider/me/verification';
  static const String providerEarnings = '/api/provider/me/earnings';
  static const String providerSubscribers = '/api/provider/me/subscribers';

  // ── Content ─────────────────────────────────────────────────────────
  static const String content = '/api/content';
  static const String contentFeed = '/api/content/feed';
  static String contentItem(String id) => '/api/content/$id';
  static String contentUnlock(String id) => '/api/content/$id/unlock';

  // ── Subscriptions ───────────────────────────────────────────────────
  static const String subscriptions = '/api/subscriptions';
  static String subscriptionCancel(String id) =>
      '/api/subscriptions/$id/cancel';
  static String subscriptionRenew(String id) => '/api/subscriptions/$id/renew';

  // ── Chat ────────────────────────────────────────────────────────────
  static const String chatThreads = '/api/chat/threads';
  static String chatMessages(String threadId) =>
      '/api/chat/threads/$threadId/messages';
  static String chatRead(String threadId) => '/api/chat/threads/$threadId/read';
  static String chatSession(String id) => '/api/chat/sessions/$id';

  // ── Media ───────────────────────────────────────────────────────────
  static const String mediaUploadUrl = '/api/media/upload-url';
  static String mediaConfirm(String id) => '/api/media/$id/confirm';
  static String mediaViewUrl(String id) => '/api/media/$id/view-url';

  // ── Blocking ────────────────────────────────────────────────────────
  static const String blocks = '/api/blocks';
  static String unblock(String id) => '/api/blocks/$id';

  // ── Push devices ────────────────────────────────────────────────────
  static const String devices = '/api/devices';
  // FCM tokens carry ':' and can carry '/', so the path segment is encoded.
  static String device(String token) =>
      '/api/devices/${Uri.encodeComponent(token)}';

  // ── Notifications (Profile → Notifications) ─────────────────────────
  static const String notifications = '/api/notifications';
  static const String notificationsUnreadCount =
      '/api/notifications/unread-count';
  static const String notificationsReadAll = '/api/notifications/read-all';
  static String notificationRead(String id) => '/api/notifications/$id/read';

  // ── Withdrawals (PROPOSED — not implemented server-side yet) ────────
  // Guarded by AppConfig.withdrawalsEnabled. See BACKEND_REQUIREMENTS.md.
  static const String withdrawalMethods = '/api/provider/me/payout-methods';
  static const String withdrawals = '/api/provider/me/withdrawals';

  /// Default seconds before an idle request is aborted. Render free-tier
  /// instances can cold-start, so we allow a generous window.
  static const Duration timeout = Duration(seconds: 40);

  /// The raw S3 `PUT` gets its own, longer timeout rather than [timeout]:
  /// it is carrying a file body, not a JSON call, and can legitimately take
  /// longer on a slow connection. Without a timeout at all here, a response
  /// that never arrives — even after the bytes have already landed in S3,
  /// which does happen on a lossy link — hangs the upload forever with no
  /// error and nothing to retry.
  static const Duration uploadTimeout = Duration(seconds: 90);
}
