/// Every user-visible mention of the product name lives here, so a rebrand is
/// a one-line change rather than a grep across the views.
class AppBranding {
  AppBranding._();

  /// Which app this build is, sent to the backend as `X-App` on every request
  /// (and as `auth.app` on the socket). The three apps share one backend: a
  /// female host's account signs in to all of them, but a male member account
  /// belongs to the one app it was created in, so the backend needs to know
  /// which app is asking.
  static const String clientAppId = 'mallufrnd';

  /// Wordmark as it appears in the UI.
  static const String appName = 'Mallu Frnd';

  /// Split wordmark — rendered as two weights on the splash and auth header.
  static const String namePrefix = 'Mallu';
  static const String nameSuffix = 'Friend';

  /// Sits under the wordmark on the splash screen.
  static const String tagline = 'Real people. Real conversations.';

  /// Spaced-out kicker under the splash wordmark. Short on purpose — it is
  /// letter-spaced, so a full sentence would not fit a 360dp screen.
  static const String splashKicker = 'MEET · CHAT · CALL';

  /// Short pill line on the auth header.
  static const String badge = 'Verified members only';
}
