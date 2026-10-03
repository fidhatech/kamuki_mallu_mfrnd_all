import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';

/// Pale specks drifting slowly upward — the app's port of Magic UI's
/// `particles`, as used behind the admin console's sign-in panel. Jasmine
/// petals, if you squint.
///
/// One [CustomPainter] on a [Ticker]: no widgets per particle, so a few dozen
/// cost almost nothing even behind a form. Honours the system "remove
/// animations" setting by painting a still field.
class DriftingParticles extends StatefulWidget {
  const DriftingParticles({
    super.key,
    this.count = 46,
    this.color = const Color(0xFFFFD6E2),
    this.speed = 9,
    this.maxRadius = 1.8,
  });

  final int count;
  final Color color;

  /// Upward drift in logical pixels per second.
  final double speed;
  final double maxRadius;

  @override
  State<DriftingParticles> createState() => _DriftingParticlesState();
}

class _Particle {
  _Particle(math.Random r)
      : x = r.nextDouble(),
        y = r.nextDouble(),
        radius = 0.5 + r.nextDouble(),
        drift = 0.5 + r.nextDouble(),
        phase = r.nextDouble() * math.pi * 2,
        alpha = 0.25 + r.nextDouble() * 0.55;

  double x, y; // 0..1 of the box
  final double radius, drift, phase, alpha;
}

class _DriftingParticlesState extends State<DriftingParticles> with SingleTickerProviderStateMixin {
  final _rand = math.Random(7);
  late final List<_Particle> _particles = List.generate(widget.count, (_) => _Particle(_rand));
  late final Ticker _ticker = createTicker(_tick);
  final _time = ValueNotifier<double>(0);
  Duration _last = Duration.zero;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final still = MediaQuery.of(context).disableAnimations;
    if (still && _ticker.isActive) _ticker.stop();
    if (!still && !_ticker.isActive) _ticker.start();
  }

  void _tick(Duration elapsed) {
    final dt = (elapsed - _last).inMicroseconds / 1e6;
    _last = elapsed;
    _time.value = elapsed.inMicroseconds / 1e6;
    // The first tick can land on the warm-up frame, before this widget has
    // been laid out — `context.size` asserts then, so skip until it has.
    final render = context.findRenderObject();
    if (render is! RenderBox || !render.hasSize) return;
    final box = render.size;
    if (box.height == 0) return;
    for (final p in _particles) {
      p.y -= widget.speed * p.drift * dt / box.height;
      if (p.y < -0.02) {
        p
          ..y = 1.02
          ..x = _rand.nextDouble();
      }
    }
  }

  @override
  void dispose() {
    _ticker.dispose();
    _time.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: RepaintBoundary(
        child: CustomPaint(
          size: Size.infinite,
          painter: _ParticlePainter(_particles, _time, widget.color, widget.maxRadius),
        ),
      ),
    );
  }
}

class _ParticlePainter extends CustomPainter {
  _ParticlePainter(this.particles, this.time, this.color, this.maxRadius) : super(repaint: time);

  final List<_Particle> particles;
  final ValueNotifier<double> time;
  final Color color;
  final double maxRadius;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint();
    for (final p in particles) {
      // A slow sideways sway and a twinkle, both off each particle's own phase.
      final sway = math.sin(time.value * 0.6 + p.phase) * 6;
      final twinkle = 0.65 + 0.35 * math.sin(time.value * 1.3 + p.phase);
      paint.color = color.withValues(alpha: p.alpha * twinkle);
      canvas.drawCircle(Offset(p.x * size.width + sway, p.y * size.height), p.radius * maxRadius, paint);
    }
  }

  @override
  bool shouldRepaint(covariant _ParticlePainter old) => false;
}
