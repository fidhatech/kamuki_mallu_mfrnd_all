import 'package:flutter/material.dart';

/// Central colour palette — the admin console's "Jasmine" design system
/// (admin-console/app/globals.css), converted from its oklch tokens so the app
/// and the console read as one product.
///
/// It comes from the Mallu Frnd logo: one hot rose (#F2275F) set against the
/// near-black ink of the silhouettes, on a paper neutral carrying a faint
/// trace of that rose. Rules carried over from the console:
///  - ROSE IS THE BRAND. [primary] is what a person is invited to press.
///  - RED IS RESERVED. [error] is a brick hue ~25° off the rose, so a
///    destructive control can never be mistaken for a primary one.
///  - GREEN IS ALIVE. [success] marks someone live / a thing that worked.
///
/// The token names predate this palette and are kept so every screen picks it
/// up at once; [coral], [plum] and [violet] now name steps of the rose → ink
/// ramp rather than their old hues.
class AppColors {
  AppColors._();

  // Brand
  /// Brand rose, straight off the logo. Glyphs, glows, focus — not text on white.
  static const Color brand = Color(0xFFF2275F);

  /// The pressable rose: white text on it clears WCAG AA (5.1:1).
  static const Color rose = Color(0xFFD4164F);
  static const Color coral = Color(0xFFB50E45); // one step deeper, for gradient ends
  static const Color plum = Color(0xFF74052F); // deep rose
  static const Color violet = Color(0xFF190A12); // silhouette ink

  static const Color primary = rose;

  /// True while the dark palette is in force. Set only by ThemeController,
  /// which rebuilds the whole app right after — so every token below is read
  /// fresh on the next frame.
  static bool dark = false;

  // Surfaces — the neutrals flip with the theme; the brand colours don't.
  static Color get background => dark ? const Color(0xFF130B0F) : const Color(0xFFFBF5F7);
  static Color get surface => dark ? const Color(0xFF1E1419) : const Color(0xFFFFFDFE);
  static Color get field => dark ? const Color(0xFF2A1D23) : const Color(0xFFF5E9ED);
  static Color get fieldBorder => dark ? const Color(0xFF3B2B32) : const Color(0xFFE7DADE);

  /// A rose wash for selected / hovered surfaces; pair with [roseText].
  static Color get accent => dark ? const Color(0xFF3D1524) : const Color(0xFFFBE0E5);
  static Color get roseText => dark ? const Color(0xFFFF8DAB) : const Color(0xFFAB003B);

  // Text
  static Color get textPrimary => dark ? const Color(0xFFF7EEF1) : const Color(0xFF191419);
  static Color get textSecondary => dark ? const Color(0xFFBFADB5) : const Color(0xFF554950);
  static const Color textOnBrand = Colors.white;

  // Coins — gold, and only coins. Rose is what you press; gold is what you
  // hold. A balance, a price, a bonus: gold. A button that spends it: rose.
  static const Color gold = Color(0xFFF5B82E);
  static const Color goldLight = Color(0xFFFFE7A3);
  static const Color goldDeep = Color(0xFF9C6400);

  /// Gold that reads as text on the page (AA on paper and on the dark surface).
  static Color get goldText => dark ? const Color(0xFFFFCF5C) : const Color(0xFF855400);

  /// A pale gold surface for coin tiles and bonus badges.
  static Color get goldWash => dark ? const Color(0xFF342710) : const Color(0xFFFFF3D4);

  /// Struck metal: pale highlight, full gold, burnt edge.
  static const LinearGradient goldGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFFFEDB0), Color(0xFFF7BF3A), Color(0xFFC4850E)],
    stops: [0.0, 0.5, 1.0],
  );

  // Utility
  static const Color error = Color(0xFFB52300);
  static const Color success = Color(0xFF0F7A3D);
  static Color get divider => fieldBorder;

  /// Buttons and small brand surfaces: rose into its deeper step.
  static const LinearGradient brandGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFE22C5B), coral],
  );

  /// Full-bleed brand backdrop — the console's sign-in panel: rose, through
  /// deep rose, into silhouette ink. White type reads across all of it.
  static const LinearGradient auroraGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFE22C5B), Color(0xFF870037), Color(0xFF250B1B)],
    stops: [0.0, 0.55, 1.0],
  );
}
