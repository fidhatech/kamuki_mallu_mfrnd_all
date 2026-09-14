/// Every user-visible mention of the product name lives here, so a rebrand is
/// a one-line change rather than a grep across the views.
class AppBranding {
  AppBranding._();

  /// Wordmark as it appears in the UI.
  static const String appName = 'MalluFriend';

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
