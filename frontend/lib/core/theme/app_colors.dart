import 'package:flutter/material.dart';

/// Central colour palette for MalluFriend.
///
/// The brand leans on a warm romantic flame gradient (rose → coral) lifted by
/// a deep violet, on soft near-white surfaces.
class AppColors {
  AppColors._();

  // Brand
  static const Color rose = Color(0xFFFF4E88);
  static const Color coral = Color(0xFFFF7854);
  static const Color plum = Color(0xFFC94BEA);
  static const Color violet = Color(0xFF7A28D9);

  // Primary used across buttons / accents.
  static const Color primary = rose;

  // Surfaces
  static const Color background = Color(0xFFFDF7F9);
  static const Color surface = Colors.white;
  static const Color field = Color(0xFFF7F2F5);
  static const Color fieldBorder = Color(0xFFE7DDE4);

  // Text
  static const Color textPrimary = Color(0xFF201A22);
  static const Color textSecondary = Color(0xFF8A8290);
  static const Color textOnBrand = Colors.white;

  // Utility
  static const Color error = Color(0xFFE23D5C);
  static const Color success = Color(0xFF34C759);
  static const Color divider = Color(0xFFECE4E8);

  /// The signature flame gradient used on buttons, the splash and headers.
  static const LinearGradient brandGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [rose, coral],
  );

  /// The full-screen gradient behind the splash and auth artwork. The deep
  /// violet at the top is what keeps large white type readable up there.
  static const LinearGradient auroraGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [violet, plum, rose, coral],
    stops: [0.0, 0.34, 0.68, 1.0],
  );
}
