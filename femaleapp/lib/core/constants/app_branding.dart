/// Every user-visible mention of the product name lives here, so a rebrand is
/// a one-line change rather than a grep across the views.
class AppBranding {
  AppBranding._();

  /// Which app this build is, sent to the backend as `X-App` on every request
  /// (and as `auth.app` on the socket). The three apps share one backend: a
  /// female host's account signs in to all of them, but a male member account
  /// belongs to the one app it was created in, so the backend needs to know
  /// which app is asking.
  static const String clientAppId = 'mfrndhost';

  /// Wordmark as it appears in the UI.
  static const String appName = 'M FRND HOST';

  /// Split wordmark — rendered as two weights on the splash and auth header.
  /// The suffix carries its own leading space so the two read "M FRND HOST".
  static const String namePrefix = 'M FRND';
  static const String nameSuffix = ' HOST';

  /// Sits under the wordmark on the splash screen.
  static const String tagline = 'Go live. Get paid.';

  /// Spaced-out kicker under the splash wordmark. Short on purpose — it is
  /// letter-spaced, so a full sentence would not fit a 360dp screen.
  static const String splashKicker = 'CHAT · CALL · EARN';

  /// Short pill line on the auth header.
  static const String badge = 'Verified hosts only';
}
