import 'package:flutter/material.dart';

import '../constants/app_branding.dart';
import '../theme/app_colors.dart';

/// The MalluFriend app mark: a gradient squircle carrying two linked hearts,
/// with a glossy highlight so it reads as an app icon rather than a plain
/// container.
///
/// [onBrand] flips it for use on top of the gradient backdrop — a soft white
/// tile with a gradient heart — which keeps the mark legible on the splash and
/// auth screens without a second asset.
class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.size = 96, this.onBrand = false});

  /// Width and height of the tile.
  final double size;

  /// Invert the mark for placement over the brand gradient.
  final bool onBrand;

  @override
  Widget build(BuildContext context) {
    final radius = size * 0.3;
    return Container(
      height: size,
      width: size,
      decoration: BoxDecoration(
        gradient: onBrand ? null : AppColors.brandGradient,
        color: onBrand ? Colors.white : null,
        borderRadius: BorderRadius.circular(radius),
        boxShadow: [
          BoxShadow(
            color: (onBrand ? AppColors.plum : AppColors.rose)
                .withOpacity(onBrand ? 0.32 : 0.38),
            blurRadius: size * 0.34,
            spreadRadius: -size * 0.04,
            offset: Offset(0, size * 0.12),
          ),
        ],
      ),
      child: Stack(
        alignment: Alignment.center,
        children: [
          // Glossy top-left highlight.
          Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(radius),
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [
                    Colors.white.withOpacity(onBrand ? 0.0 : 0.28),
                    Colors.white.withOpacity(0.0),
                  ],
                ),
              ),
            ),
          ),
          _LinkedHearts(size: size, onBrand: onBrand),
        ],
      ),
    );
  }
}

/// Two hearts leaning into each other — the "friend" half of the name.
class _LinkedHearts extends StatelessWidget {
  const _LinkedHearts({required this.size, required this.onBrand});

  final double size;
  final bool onBrand;

  @override
  Widget build(BuildContext context) {
    final big = size * 0.44;
    final small = size * 0.26;
    final tint = onBrand ? AppColors.rose : Colors.white;

    return SizedBox(
      height: size * 0.62,
      width: size * 0.68,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned(
            left: 0,
            bottom: 0,
            child: Transform.rotate(
              angle: -0.18,
              child: Icon(Icons.favorite_rounded, size: big, color: tint),
            ),
          ),
          Positioned(
            right: 0,
            top: 0,
            child: Transform.rotate(
              angle: 0.24,
              child: Icon(
                Icons.favorite_rounded,
                size: small,
                color: onBrand
                    ? AppColors.coral.withOpacity(0.85)
                    : Colors.white.withOpacity(0.72),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The two-tone wordmark: "Mallu" in a lighter weight, "Friend" solid.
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
          fontSize: fontSize,
          height: 1.05,
          letterSpacing: -0.6,
          color: color,
        ),
        children: [
          TextSpan(
            text: AppBranding.namePrefix,
            style: TextStyle(
              fontWeight: FontWeight.w400,
              color: color.withOpacity(0.92),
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
