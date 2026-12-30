import 'package:flutter/material.dart';

import '../constants/app_branding.dart';
import '../theme/app_colors.dart';
import '../theme/app_text_styles.dart';

/// The app mark: the M FRND HOST emblem (the two figures forming the M, under
/// the crown), cropped from assets/logo/female_logo.jpeg.
///
/// [onBrand] sets it on a paper disc, the way the console's sign-in panel
/// does: the emblem's own rose would vanish into a rose backdrop, and its ink
/// silhouettes need a light ground. Off-brand it sits bare, in its ink or
/// paper variant to suit the theme's brightness.
class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.size = 96, this.onBrand = false});

  /// Width and height of the mark (the disc, when [onBrand]).
  final double size;

  /// Put the mark on a paper disc for use over the brand gradient.
  final bool onBrand;

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    if (!onBrand) {
      return Image.asset(
        dark ? 'assets/brand/mark-dark.png' : 'assets/brand/mark-light.png',
        width: size,
        height: size,
        filterQuality: FilterQuality.medium,
        semanticLabel: '${AppBranding.appName} logo',
      );
    }
    return Container(
      height: size,
      width: size,
      padding: EdgeInsets.all(size * 0.12),
      decoration: BoxDecoration(
        color: Colors.white,
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white.withOpacity(0.18), width: size * 0.05, strokeAlign: BorderSide.strokeAlignOutside),
        boxShadow: [
          BoxShadow(
            color: AppColors.violet.withOpacity(0.45),
            blurRadius: size * 0.5,
            spreadRadius: -size * 0.1,
            offset: Offset(0, size * 0.18),
          ),
        ],
      ),
      child: Image.asset(
        'assets/brand/mark-light.png',
        filterQuality: FilterQuality.medium,
        semanticLabel: '${AppBranding.appName} logo',
      ),
    );
  }
}

/// The two-tone wordmark: "M FRND" softer, " HOST" solid. Set in the heavy
/// sans rather than the serif, to match the logo's geometric lettering.
class BrandWordmark extends StatelessWidget {
  const BrandWordmark({
    super.key,
    this.fontSize = 28,
    this.color = AppColors.textOnBrand,
  });

  final double fontSize;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Text.rich(
      TextSpan(
        style: TextStyle(
          fontFamily: AppTextStyles.sans,
          fontSize: fontSize,
          height: 1.05,
          letterSpacing: 0.5,
          color: color,
        ),
        children: [
          TextSpan(
            text: AppBranding.namePrefix,
            style: TextStyle(
              fontWeight: FontWeight.w800,
              color: color.withOpacity(0.85),
            ),
          ),
          const TextSpan(
            text: AppBranding.nameSuffix,
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
        ],
      ),
    );
  }
}
