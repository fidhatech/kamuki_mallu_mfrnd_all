import 'package:flutter/material.dart';

import 'app_colors.dart';

/// KAMUKI's type system: Nunito — rounded and friendly — carries display,
/// headings and everything you read and tap; Plex Mono sets figures — credits,
/// rates, timers — so numbers line up. Both are bundled (pubspec.yaml), so the
/// app still renders identically offline.
///
/// [serif] is kept as a name (call sites use it for "display" text) but now
/// points at Nunito too; display weights go heavier instead.
class AppTextStyles {
  AppTextStyles._();

  static const String serif = 'Nunito';
  static const String sans = 'Nunito';
  static const String mono = 'IBMPlexMono';

  /// Big wordmark on the splash / auth headers.
  static const TextStyle wordmark = TextStyle(
    fontFamily: serif,
    fontSize: 40,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.4,
    height: 1.05,
    color: AppColors.textOnBrand,
  );

  /// The headline over the brand backdrop — oversized, set on two lines.
  static const TextStyle display = TextStyle(
    fontFamily: serif,
    fontSize: 34,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.4,
    height: 1.12,
    color: AppColors.textOnBrand,
  );

  static TextStyle get heading => TextStyle(
    fontFamily: serif,
    fontSize: 26,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.2,
    height: 1.15,
    color: AppColors.textPrimary,
  );

  static TextStyle get subheading => TextStyle(
    fontFamily: sans,
    fontSize: 15,
    fontWeight: FontWeight.w400,
    height: 1.45,
    color: AppColors.textSecondary,
  );

  static TextStyle get label => TextStyle(
    fontFamily: sans,
    fontSize: 13,
    fontWeight: FontWeight.w600,
    color: AppColors.textPrimary,
  );

  static TextStyle get body => TextStyle(
    fontFamily: sans,
    fontSize: 15,
    fontWeight: FontWeight.w500,
    color: AppColors.textPrimary,
  );

  static const TextStyle button = TextStyle(
    fontFamily: sans,
    fontSize: 16,
    fontWeight: FontWeight.w700,
    letterSpacing: 0.2,
    color: AppColors.textOnBrand,
  );

  /// Fine print: terms line, trust chips, helper text under a field.
  static TextStyle get caption => TextStyle(
    fontFamily: sans,
    fontSize: 12.5,
    fontWeight: FontWeight.w500,
    height: 1.45,
    color: AppColors.textSecondary,
  );

  static const TextStyle link = TextStyle(
    fontFamily: sans,
    fontSize: 14,
    fontWeight: FontWeight.w600,
    color: AppColors.primary,
  );

  /// Figures: credits, rates, call timers. Tabular so columns don't jitter.
  static TextStyle get figure => TextStyle(
    fontFamily: mono,
    fontSize: 15,
    fontWeight: FontWeight.w500,
    fontFeatures: [FontFeature.tabularFigures()],
    color: AppColors.textPrimary,
  );
}
