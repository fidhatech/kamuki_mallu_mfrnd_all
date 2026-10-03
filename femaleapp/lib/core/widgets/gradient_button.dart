import 'package:flutter/material.dart';

import '../theme/app_colors.dart';
import '../theme/app_text_styles.dart';

/// The primary call-to-action across the app: a rose pill with a built-in
/// loading state, a press-in scale so the tap feels physical, and — while it's
/// ready to press — a band of light that sweeps across it every few seconds
/// (the app's port of Magic UI's shimmer button). The sweep stops while
/// loading or disabled, and under the system "remove animations" setting.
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

class _GradientButtonState extends State<GradientButton> with SingleTickerProviderStateMixin {
  bool _pressed = false;
  late final AnimationController _shine = AnimationController(vsync: this, duration: const Duration(milliseconds: 3200));

  bool get _enabled => widget.onPressed != null && !widget.loading;

  void _syncShine() {
    final still = MediaQuery.of(context).disableAnimations;
    if (_enabled && !still) {
      if (!_shine.isAnimating) _shine.repeat();
    } else {
      _shine
        ..stop()
        ..value = 0;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncShine();
  }

  @override
  void didUpdateWidget(covariant GradientButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncShine();
  }

  @override
  void dispose() {
    _shine.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final enabled = _enabled;

    return AnimatedOpacity(
      duration: const Duration(milliseconds: 180),
      opacity: enabled ? 1 : 0.55,
      child: AnimatedScale(
        duration: const Duration(milliseconds: 120),
        scale: _pressed && enabled ? 0.97 : 1,
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: AppColors.brandGradient,
            borderRadius: BorderRadius.circular(16),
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
              borderRadius: BorderRadius.circular(16),
              splashColor: Colors.white.withOpacity(0.18),
              highlightColor: Colors.transparent,
              onTap: enabled ? widget.onPressed : null,
              onTapDown:
                  enabled ? (_) => setState(() => _pressed = true) : null,
              onTapUp: (_) => setState(() => _pressed = false),
              onTapCancel: () => setState(() => _pressed = false),
              child: SizedBox(
                height: 56,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    // The sweep: a soft diagonal band crossing in the first
                    // third of each cycle, then resting off-screen.
                    ClipRRect(
                      borderRadius: BorderRadius.circular(16),
                      child: AnimatedBuilder(
                        animation: _shine,
                        builder: (context, _) {
                          final t = (_shine.value / 0.34).clamp(0.0, 1.0);
                          if (t == 0 || t == 1) return const SizedBox.shrink();
                          return FractionallySizedBox(
                            alignment: Alignment(-1.6 + 3.2 * t, 0),
                            widthFactor: 0.35,
                            child: Transform(
                              transform: Matrix4.skewX(-0.35),
                              child: DecoratedBox(
                                decoration: BoxDecoration(
                                  gradient: LinearGradient(colors: [
                                    Colors.white.withValues(alpha: 0),
                                    Colors.white.withValues(alpha: 0.28),
                                    Colors.white.withValues(alpha: 0),
                                  ]),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                    Center(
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
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
