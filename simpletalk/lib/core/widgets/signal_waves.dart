import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_colors.dart';

/// The logo's call waves as a background pattern: concentric arcs radiating
/// from a corner, round-capped like the ones beside the phone in the mark.
///
/// Purely decorative — wrap it in [Positioned.fill] behind a card's content.
class SignalWaves extends StatelessWidget {
  const SignalWaves({
    super.key,
    this.color = AppColors.brand,
    this.origin = const Alignment(1.15, -1.25),
    this.rings = 5,
    this.spacing = 34,
    this.strokeWidth = 10,
    this.opacity = 0.16,
  });

  final Color color;

  /// Where the waves radiate from, in the card's own alignment space.
  final Alignment origin;
  final int rings;
  final double spacing;
  final double strokeWidth;

  /// Opacity of the innermost ring; each ring further out fades a little.
  final double opacity;

  @override
  Widget build(BuildContext context) => IgnorePointer(
        child: CustomPaint(
          painter: _WavesPainter(color, origin, rings, spacing, strokeWidth, opacity),
        ),
      );
}

class _WavesPainter extends CustomPainter {
  _WavesPainter(this.color, this.origin, this.rings, this.spacing, this.strokeWidth, this.opacity);

  final Color color;
  final Alignment origin;
  final int rings;
  final double spacing;
  final double strokeWidth;
  final double opacity;

  @override
  void paint(Canvas canvas, Size size) {
    final centre = origin.alongSize(size);
    // Aim the arcs at the middle of the card, so they always face inward.
    final facing = math.atan2(size.height / 2 - centre.dy, size.width / 2 - centre.dx);
    const sweep = math.pi * 0.42;
    for (var i = 0; i < rings; i++) {
      final r = spacing * (i + 2);
      final paint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeWidth = strokeWidth
        ..color = color.withValues(alpha: opacity * (1 - i / (rings + 1)));
      canvas.drawArc(Rect.fromCircle(center: centre, radius: r), facing - sweep / 2, sweep, false, paint);
    }
  }

  @override
  bool shouldRepaint(_WavesPainter old) =>
      old.color != color || old.origin != origin || old.rings != rings || old.spacing != spacing || old.opacity != opacity;
}
