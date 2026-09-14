import 'package:flutter/material.dart';

import 'app_colors.dart';

/// Reusable text styles. We deliberately avoid a network font package so the
/// app renders identically offline; weight + letter-spacing carry the tone.
class AppTextStyles {
  AppTextStyles._();

  /// Big romantic wordmark used on the splash / auth headers.
  static const TextStyle wordmark = TextStyle(
    fontSize: 40,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.5,
    height: 1.05,
    color: AppColors.textOnBrand,
  );

  /// The headline over the gradient backdrop — tight, oversized and set on
  /// two lines, which is what gives the auth screens their scale.
  static const TextStyle display = TextStyle(
    fontSize: 34,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.9,
    height: 1.12,
    color: AppColors.textOnBrand,
  );

  static const TextStyle heading = TextStyle(
    fontSize: 26,
    fontWeight: FontWeight.w800,
    letterSpacing: -0.4,
    color: AppColors.textPrimary,
  );

  static const TextStyle subheading = TextStyle(
    fontSize: 15,
    fontWeight: FontWeight.w400,
    height: 1.4,
    color: AppColors.textSecondary,
  );

  static const TextStyle label = TextStyle(
    fontSize: 13,
    fontWeight: FontWeight.w600,
    color: AppColors.textPrimary,
  );

  static const TextStyle body = TextStyle(
    fontSize: 15,
    fontWeight: FontWeight.w500,
    color: AppColors.textPrimary,
  );

  static const TextStyle button = TextStyle(
    fontSize: 16,
    fontWeight: FontWeight.w700,
    letterSpacing: 0.2,
    color: AppColors.textOnBrand,
  );

  /// Fine print: terms line, trust chips, helper text under a field.
  static const TextStyle caption = TextStyle(
    fontSize: 12.5,
    fontWeight: FontWeight.w500,
    height: 1.45,
    color: AppColors.textSecondary,
  );

  static const TextStyle link = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w700,
    color: AppColors.primary,
  );
}
