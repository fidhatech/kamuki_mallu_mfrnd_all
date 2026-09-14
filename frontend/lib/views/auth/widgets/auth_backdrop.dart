import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/theme/app_colors.dart';

/// The full-bleed animated background shared by every auth screen.
///
/// A three-stop aurora gradient with three soft light blooms that drift on a
/// long loop, plus a scatter of faint hearts. Deliberately built from radial
/// gradients rather than [BackdropFilter]/[ImageFiltered] blurs: this paints
/// every frame behind the form, and a real blur here costs far more than the
/// look is worth on a low-end phone.
class AuthBackdrop extends StatefulWidget {
  const AuthBackdrop({super.key});

  @override
  State<AuthBackdrop> createState() => _AuthBackdropState();
}

class _AuthBackdropState extends State<AuthBackdrop>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 18),
  )..repeat();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // The deep violet runs under the status bar, so its icons have to invert
    // or they are unreadable. Annotated here rather than globally: the signed-in
    // screens are light and need the dark set back.
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: const SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.light,
        statusBarBrightness: Brightness.dark,
      ),
      child: RepaintBoundary(
        child: DecoratedBox(
          decoration: const BoxDecoration(gradient: AppColors.auroraGradient),
          child: AnimatedBuilder(
            animation: _controller,
            builder: (context, _) {
              final t = _controller.value * 2 * math.pi;
              return Stack(
                children: [
                  // Warm bloom drifting across the top-right.
                  _Bloom(
                    alignment: Alignment(
                      0.85 + 0.12 * math.sin(t),
                      -0.75 + 0.10 * math.cos(t),
                    ),
                    color: AppColors.coral,
                    diameter: 340,
                    opacity: 0.55,
                  ),
                  // Cool bloom sweeping the left edge on a slower phase.
                  _Bloom(
                    alignment: Alignment(
                      -0.95 + 0.10 * math.cos(t * 0.7),
                      -0.15 + 0.18 * math.sin(t * 0.7),
                    ),
                    color: AppColors.plum,
                    diameter: 300,
                    opacity: 0.5,
                  ),
                  // A wide, near-white lift behind the wordmark.
                  _Bloom(
                    alignment: Alignment(0.05 * math.sin(t * 0.5), -0.55),
                    color: Colors.white,
                    diameter: 420,
                    opacity: 0.18,
                  ),
                  _FloatingHearts(phase: t),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

/// One soft circular light bloom.
class _Bloom extends StatelessWidget {
  const _Bloom({
    required this.alignment,
    required this.color,
    required this.diameter,
    required this.opacity,
  });

  final Alignment alignment;
  final Color color;
  final double diameter;
  final double opacity;

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: alignment,
      child: IgnorePointer(
        child: Container(
          height: diameter,
          width: diameter,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: RadialGradient(
              colors: [
                color.withOpacity(opacity),
                color.withOpacity(opacity * 0.35),
                color.withOpacity(0),
              ],
              stops: const [0, 0.55, 1],
            ),
          ),
        ),
      ),
    );
  }
}

/// Barely-there hearts rising behind the header — the only literal romance
/// cue on the screen, kept low-contrast so it never competes with the form.
class _FloatingHearts extends StatelessWidget {
  const _FloatingHearts({required this.phase});

  final double phase;

  /// x alignment, base y alignment, size, drift speed multiplier.
  static const _spec = <List<double>>[
    [-0.62, -0.34, 16, 1.0],
    [0.58, -0.52, 12, 1.4],
    [-0.28, -0.68, 10, 0.8],
    [0.78, -0.18, 14, 1.2],
    [0.16, -0.28, 9, 1.6],
  ];

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Stack(
        children: [
          for (final s in _spec)
            Align(
              alignment: Alignment(s[0], s[1] + 0.06 * math.sin(phase * s[3])),
              child: Transform.rotate(
                angle: 0.25 * math.cos(phase * s[3]),
                child: Icon(
                  Icons.favorite_rounded,
                  size: s[2],
                  color: Colors.white.withOpacity(0.22),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
