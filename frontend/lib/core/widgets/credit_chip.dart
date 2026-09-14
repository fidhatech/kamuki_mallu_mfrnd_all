import 'package:flutter/material.dart';

import '../theme/app_colors.dart';

/// A price or balance pill.
///
/// `0` is a legitimate price in this product and it means **free** — showing
/// "0 credits" reads like a bug, so this widget refuses to render it and says
/// "Free" instead. Everywhere.
class CreditChip extends StatelessWidget {
  const CreditChip({
    super.key,
    required this.credits,
    this.suffix,
    this.icon,
    this.tone = CreditTone.neutral,
    this.dense = false,
  });

  /// A per-minute rate chip.
  const CreditChip.perMinute({
    super.key,
    required this.credits,
    this.icon,
    this.tone = CreditTone.neutral,
    this.dense = false,
  }) : suffix = '/min';

  final int credits;
  final String? suffix;
  final IconData? icon;
  final CreditTone tone;
  final bool dense;

  bool get isFree => credits <= 0;

  @override
  Widget build(BuildContext context) {
    final colors = _palette(tone);
    final label = isFree ? 'Free' : '$credits${suffix ?? ' credits'}';

    return Container(
      padding: EdgeInsets.symmetric(
        horizontal: dense ? 8 : 10,
        vertical: dense ? 4 : 6,
      ),
      decoration: BoxDecoration(
        color: colors.$1,
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: dense ? 12 : 14, color: colors.$2),
            const SizedBox(width: 5),
          ],
          Text(
            label,
            style: TextStyle(
              color: colors.$2,
              fontWeight: FontWeight.w700,
              fontSize: dense ? 11 : 12.5,
            ),
          ),
        ],
      ),
    );
  }

  (Color, Color) _palette(CreditTone tone) {
    switch (tone) {
      case CreditTone.brand:
        return (AppColors.rose.withOpacity(0.12), AppColors.rose);
      case CreditTone.positive:
        return (AppColors.success.withOpacity(0.14), const Color(0xFF1E8E3E));
      case CreditTone.warning:
        return (AppColors.error.withOpacity(0.12), AppColors.error);
      case CreditTone.onDark:
        return (Colors.white.withOpacity(0.18), Colors.white);
      case CreditTone.neutral:
        return (AppColors.field, AppColors.textSecondary);
    }
  }
}

enum CreditTone { neutral, brand, positive, warning, onDark }
