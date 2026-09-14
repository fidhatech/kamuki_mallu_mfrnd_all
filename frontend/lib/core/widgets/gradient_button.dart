import 'package:flutter/material.dart';

import '../theme/app_colors.dart';
import '../theme/app_text_styles.dart';

/// The primary call-to-action across the app: a rounded, flame-gradient pill
/// with a built-in loading state, a soft coloured glow and a press-in scale so
/// the tap feels physical rather than flat.
class GradientButton extends StatefulWidget {
  const GradientButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.loading = false,
    this.icon,
    this.trailingIcon,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool loading;

  /// Leading glyph, before the label.
  final IconData? icon;

  /// Trailing glyph, after the label — an arrow on "continue"-style actions.
  final IconData? trailingIcon;

  @override
  State<GradientButton> createState() => _GradientButtonState();
}

class _GradientButtonState extends State<GradientButton> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onPressed != null && !widget.loading;

    return AnimatedOpacity(
      duration: const Duration(milliseconds: 180),
      opacity: enabled ? 1 : 0.55,
      child: AnimatedScale(
        duration: const Duration(milliseconds: 120),
        scale: _pressed && enabled ? 0.97 : 1,
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: AppColors.brandGradient,
            borderRadius: BorderRadius.circular(20),
            boxShadow: [
              // Kept inside the card's padding: a wider glow gets sliced off
              // by the sheet's rounded clip and reads as a stray band.
              BoxShadow(
                color: AppColors.rose.withOpacity(enabled ? 0.34 : 0.1),
                blurRadius: 16,
                spreadRadius: -6,
                offset: const Offset(0, 7),
              ),
            ],
          ),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              borderRadius: BorderRadius.circular(20),
              splashColor: Colors.white.withOpacity(0.18),
              highlightColor: Colors.transparent,
              onTap: enabled ? widget.onPressed : null,
              onTapDown:
                  enabled ? (_) => setState(() => _pressed = true) : null,
              onTapUp: (_) => setState(() => _pressed = false),
              onTapCancel: () => setState(() => _pressed = false),
              child: SizedBox(
                height: 58,
                child: Center(
                  child: widget.loading
                      ? const SizedBox(
                          height: 22,
                          width: 22,
                          child: CircularProgressIndicator(
                            strokeWidth: 2.4,
                            valueColor:
                                AlwaysStoppedAnimation(AppColors.textOnBrand),
                          ),
                        )
                      : Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            if (widget.icon != null) ...[
                              Icon(widget.icon,
                                  color: AppColors.textOnBrand, size: 20),
                              const SizedBox(width: 8),
                            ],
                            Text(widget.label, style: AppTextStyles.button),
                            if (widget.trailingIcon != null) ...[
                              const SizedBox(width: 8),
                              Icon(widget.trailingIcon,
                                  color: AppColors.textOnBrand, size: 20),
                            ],
                          ],
                        ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
