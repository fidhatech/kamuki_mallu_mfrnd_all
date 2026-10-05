/// Every user-visible mention of the product name lives here, so a rebrand is
/// a one-line change rather than a grep across the views.
class AppBranding {
  AppBranding._();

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
