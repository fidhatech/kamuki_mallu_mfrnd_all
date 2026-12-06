import 'package:flutter/material.dart';

/// Central colour palette, taken from the SimpleTalk logo: the signal green
/// of the call waves (#00BF63) against the solid ink of the speech bubbles,
/// on a cool paper neutral with a faint trace of that green.
///
///  - GREEN IS THE BRAND. [primary] is what a person is invited to press.
///  - INK CARRIES WEIGHT. Hero cards and the bottom bar sit on [ink] in both
///    themes, the way the logo's bubbles do.
///  - RED IS RESERVED. [error] is a true red, so a destructive control can
///    never be mistaken for a primary one.
///  - GOLD IS ONLY COINS. A balance, a price, a bonus.
///
/// The token names predate this palette and are kept so every screen picks it
/// up at once: [rose], [coral] and [plum] now name steps of the green ramp,
/// and [violet] is the logo's ink.
class AppColors {
  AppColors._();

  // Brand
  /// Logo green. Glyphs, glows, focus, the active nav pill — not text on white.
  static const Color brand = Color(0xFF00BF63);

  /// The pressable green: white text on it clears WCAG AA (4.6:1).
  static const Color rose = Color(0xFF00874A);
  static const Color coral = Color(0xFF006B3B); // one step deeper, for gradient ends
  static const Color plum = Color(0xFF0B3B24); // deep green
  static const Color violet = Color(0xFF0E1311); // logo ink

  static const Color primary = rose;

  /// The logo's ink — hero cards and the bottom bar, in both themes.
  static const Color ink = violet;

  /// True while the dark palette is in force. Set only by ThemeController,
  /// which rebuilds the whole app right after — so every token below is read
  /// fresh on the next frame.
  static bool dark = false;

  // Surfaces — the neutrals flip with the theme; the brand colours don't.
  static Color get background => dark ? const Color(0xFF0B0F0D) : const Color(0xFFF4F7F5);
  static Color get surface => dark ? const Color(0xFF151B18) : const Color(0xFFFFFFFF);
  static Color get field => dark ? const Color(0xFF1E2622) : const Color(0xFFECF1EE);
  static Color get fieldBorder => dark ? const Color(0xFF2A3430) : const Color(0xFFDFE6E2);

  /// A green wash for selected / hovered surfaces; pair with [roseText].
  static Color get accent => dark ? const Color(0xFF123524) : const Color(0xFFDDF6E8);
  static Color get roseText => dark ? const Color(0xFF5BE39B) : const Color(0xFF00703C);

  // Text
  static Color get textPrimary => dark ? const Color(0xFFEEF3F0) : const Color(0xFF101412);
  static Color get textSecondary => dark ? const Color(0xFFA3AFA9) : const Color(0xFF56615B);
  static const Color textOnBrand = Colors.white;

  // Coins — gold, and only coins. Green is what you press; gold is what you
  // hold. A balance, a price, a bonus: gold. A button that spends it: green.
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
  static const Color error = Color(0xFFD92D20);
  static const Color success = Color(0xFF0E9F57);
  static Color get divider => fieldBorder;

  /// Buttons and small brand surfaces: logo green into its deeper step.
  static const LinearGradient brandGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF12B86A), coral],
  );

  /// Full-bleed brand backdrop: green, through deep green, into ink. White
  /// type reads across all of it.
  static const LinearGradient auroraGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF12B86A), Color(0xFF0A5A33), violet],
    stops: [0.0, 0.55, 1.0],
  );

  /// The four earning streams, wherever they are charted side by side.
  static const Color streamCalls = brand;
  static const Color streamChat = Color(0xFF14B8A6);
  static const Color streamPosts = Color(0xFFA3D65C);
  static const Color streamSubs = Color(0xFF6E8BFF);
}
