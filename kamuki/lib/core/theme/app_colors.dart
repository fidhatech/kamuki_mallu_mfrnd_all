import 'package:flutter/material.dart';

/// Central colour palette — KAMUKI's "Rose Orchid", taken from the logo.
///
/// A hot rose pink (#FF1F6B) running through magenta into deep orchid purple,
/// on a blush neutral that carries a trace of that pink. Rules:
///  - PINK IS THE BRAND. [primary] is what a person is invited to press.
///  - RED IS RESERVED. [error] is a true red well off the rose, so a
///    destructive control can never be mistaken for a primary one.
///  - GREEN IS ALIVE. [success] marks someone live / a thing that worked.
///
/// The token names predate this palette (they come from the MalluFriend app
/// this was copied from) and are kept so every screen picks it up at once:
/// [rose] is the pressable pink, and [coral], [plum] and [violet] name steps
/// of the rose → orchid ramp.
class AppColors {
  AppColors._();

  // Brand
  /// Brand rose. Glyphs, glows, focus — not small text on white.
  static const Color brand = Color(0xFFFF1F6B);

  /// Light pink: highlights and sparkle at the bright end of the gradients.
  static const Color sunset = Color(0xFFFF6FA0);

  /// The pressable rose: white text on it clears WCAG AA (~5.2:1).
  static const Color rose = Color(0xFFD1105A);
  static const Color coral = Color(0xFFB0127A); // magenta, one step deeper, for gradient ends
  static const Color plum = Color(0xFF6A1B7A); // deep orchid
  static const Color violet = Color(0xFF220C24); // ink

  static const Color primary = rose;

  /// True while the dark palette is in force. Set only by ThemeController,
  /// which rebuilds the whole app right after — so every token below is read
  /// fresh on the next frame.
  static bool dark = false;

  // Surfaces — the neutrals flip with the theme; the brand colours don't.
  static Color get background => dark ? const Color(0xFF170D17) : const Color(0xFFFFF6F9);
  static Color get surface => dark ? const Color(0xFF221423) : const Color(0xFFFFFDFE);
  static Color get field => dark ? const Color(0xFF2D1B2E) : const Color(0xFFFCEBF2);
  static Color get fieldBorder => dark ? const Color(0xFF432A44) : const Color(0xFFF1D6E3);

  /// A rose wash for selected / hovered surfaces; pair with [roseText].
  static Color get accent => dark ? const Color(0xFF3E1630) : const Color(0xFFFFE0EC);
  static Color get roseText => dark ? const Color(0xFFFF8AB5) : const Color(0xFFB0124F);

  // Text
  static Color get textPrimary => dark ? const Color(0xFFFBEEF4) : const Color(0xFF2A1229);
  static Color get textSecondary => dark ? const Color(0xFFC7AFC4) : const Color(0xFF6B4F68);
  static const Color textOnBrand = Colors.white;

  // Coins — gold, and only coins. Pink is what you press; gold is what you
  // hold. A balance, a price, a bonus: gold. A button that spends it: pink.
  static const Color gold = Color(0xFFF5B82E);
  static const Color goldLight = Color(0xFFFFE7A3);
  static const Color goldDeep = Color(0xFF9C6400);

  /// Gold that reads as text on the page (AA on cream and on the dark surface).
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
  static const Color error = Color(0xFFC62828);
  static const Color success = Color(0xFF0F7A3D);

  /// A creator on another call: amber, readable on light and dark surfaces
  /// and over photos.
  static const Color busy = Color(0xFFE08A00);
  static Color get divider => fieldBorder;

  /// Buttons and small brand surfaces: rose into magenta.
  static const LinearGradient brandGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFFF1F6B), Color(0xFFC2127A)],
  );

  /// Full-bleed brand backdrop, as in the logo: rose, through magenta, into
  /// deep orchid. White type reads across all of it.
  static const LinearGradient auroraGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFFF3D7F), Color(0xFFD1127A), Color(0xFF4A1060)],
    stops: [0.0, 0.5, 1.0],
  );
}
