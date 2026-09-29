import 'package:flutter/material.dart';

import 'app_colors.dart';

/// The admin console's type system: Source Serif 4 carries display and
/// headings (the printed authority the console's wordmark has), IBM Plex Sans
/// carries everything you read and tap, and Plex Mono sets figures — credits,
/// rates, timers — so numbers line up. All three are bundled (pubspec.yaml),
/// so the app still renders identically offline.
class AppTextStyles {
  AppTextStyles._();

  static const String serif = 'SourceSerif4';
  static const String sans = 'IBMPlexSans';
  static const String mono = 'IBMPlexMono';

  /// Big wordmark on the splash / auth headers.
  static const TextStyle wordmark = TextStyle(
    fontFamily: serif,
    fontSize: 40,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.6,
    height: 1.05,
    color: AppColors.textOnBrand,
  );

  /// The headline over the brand backdrop — oversized, set on two lines.
  static const TextStyle display = TextStyle(
    fontFamily: serif,
    fontSize: 34,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.6,
    height: 1.12,
    color: AppColors.textOnBrand,
  );

  static const TextStyle heading = TextStyle(
    fontFamily: serif,
    fontSize: 26,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.3,
    height: 1.15,
    color: AppColors.textPrimary,
  );

  static const TextStyle subheading = TextStyle(
    fontFamily: sans,
    fontSize: 15,
    fontWeight: FontWeight.w400,
    height: 1.45,
    color: AppColors.textSecondary,
  );

  static const TextStyle label = TextStyle(
    fontFamily: sans,
    fontSize: 13,
    fontWeight: FontWeight.w600,
    color: AppColors.textPrimary,
  );

  static const TextStyle body = TextStyle(
    fontFamily: sans,
    fontSize: 15,
    fontWeight: FontWeight.w500,
    color: AppColors.textPrimary,
  );

  static const TextStyle button = TextStyle(
    fontFamily: sans,
    fontSize: 16,
    fontWeight: FontWeight.w600,
    letterSpacing: 0.1,
    color: AppColors.textOnBrand,
  );

  /// Fine print: terms line, trust chips, helper text under a field.
  static const TextStyle caption = TextStyle(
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
  static const TextStyle figure = TextStyle(
    fontFamily: mono,
    fontSize: 15,
    fontWeight: FontWeight.w500,
    fontFeatures: [FontFeature.tabularFigures()],
    color: AppColors.textPrimary,
  );
}
