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

  // Surfaces
  static const Color background = Color(0xFFFBF5F7);
  static const Color surface = Color(0xFFFFFDFE);
  static const Color field = Color(0xFFF5E9ED);
  static const Color fieldBorder = Color(0xFFE7DADE);

  /// A rose wash for selected / hovered surfaces; pair with [roseText].
  static const Color accent = Color(0xFFFBE0E5);
  static const Color roseText = Color(0xFFAB003B);

  // Text
  static const Color textPrimary = Color(0xFF191419);
  static const Color textSecondary = Color(0xFF554950); // 8.4:1 on surface
  static const Color textOnBrand = Colors.white;

  // Utility
  static const Color error = Color(0xFFB52300);
  static const Color success = Color(0xFF0F7A3D);
  static const Color divider = Color(0xFFE7DADE);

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
