import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_colors.dart';

/// The app's centrepiece motion: the mark floating gently while a call, a chat
/// and a heart travel round it on a faint tilted orbit — what the product does,
/// said without a word of copy. A take on Magic UI's orbiting circles with
/// depth: a chip passing behind the mark shrinks and dims, one passing in front
/// grows and sits over it.
///
/// One controller drives everything, so it's cheap. Still (chips parked, no
/// float) under the system "remove animations" setting.
class OrbitingMark extends StatefulWidget {
  const OrbitingMark({
    super.key,
    required this.child,
    this.width = 280,
    this.chipSize = 38,
    this.onDark = false,
  });

  /// The mark at the centre.
  final Widget child;

  /// Width of the orbit; its height follows from the tilt.
  final double width;
  final double chipSize;

  /// Chips and ring tuned for a dark brand backdrop (the splash).
  final bool onDark;

  @override
  State<OrbitingMark> createState() => _OrbitingMarkState();
}

class _OrbitingMarkState extends State<OrbitingMark> with SingleTickerProviderStateMixin {
  static const _icons = [Icons.call_rounded, Icons.chat_bubble_rounded, Icons.favorite_rounded];

  late final AnimationController _t = AnimationController(vsync: this, duration: const Duration(seconds: 18));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.of(context).disableAnimations) {
      _t
        ..stop()
        ..value = 0.08;
    } else if (!_t.isAnimating) {
      _t.repeat();
    }
  }

  @override
  void dispose() {
    _t.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final rx = widget.width / 2 - widget.chipSize / 2;
    final ry = rx * 0.34; // the tilt
    final height = widget.width * 0.62;

    return SizedBox(
      width: widget.width,
      height: height,
      child: AnimatedBuilder(
        animation: _t,
        builder: (context, _) {
          final chips = <(double, Widget)>[];
          for (var i = 0; i < _icons.length; i++) {
            final a = 2 * math.pi * (_t.value + i / _icons.length);
            final depth = math.sin(a); // -1 behind, +1 in front
            final near = (depth + 1) / 2;
            chips.add((
              depth,
              Transform.translate(
                offset: Offset(math.cos(a) * rx, math.sin(a) * ry),
                child: Transform.scale(
                  scale: 0.72 + 0.28 * near,
                  child: Opacity(opacity: 0.45 + 0.55 * near, child: _Chip(icon: _icons[i], size: widget.chipSize, onDark: widget.onDark)),
                ),
              ),
            ));
          }
          chips.sort((x, y) => x.$1.compareTo(y.$1));
          // Two slow cycles of float per orbit.
          final float = math.sin(_t.value * 2 * math.pi * 4) * 5;

          return Stack(
            alignment: Alignment.center,
            clipBehavior: Clip.none,
            children: [
              CustomPaint(size: Size(rx * 2, ry * 2), painter: _Ring(onDark: widget.onDark)),
              for (final c in chips.where((c) => c.$1 < 0)) c.$2,
              Transform.translate(offset: Offset(0, float), child: widget.child),
              for (final c in chips.where((c) => c.$1 >= 0)) c.$2,
            ],
          );
        },
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.icon, required this.size, required this.onDark});

  final IconData icon;
  final double size;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: onDark ? Colors.white.withValues(alpha: 0.14) : AppColors.surface,
        shape: BoxShape.circle,
        border: Border.all(color: onDark ? Colors.white.withValues(alpha: 0.28) : AppColors.fieldBorder),
        boxShadow: onDark
            ? const []
            : [BoxShadow(color: AppColors.brand.withValues(alpha: 0.16), blurRadius: 14, offset: const Offset(0, 5))],
      ),
      child: Icon(icon, size: size * 0.46, color: onDark ? Colors.white : AppColors.rose),
    );
  }
}

class _Ring extends CustomPainter {
  _Ring({required this.onDark});

  final bool onDark;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawOval(
      Offset.zero & size,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = onDark ? Colors.white.withValues(alpha: 0.18) : AppColors.rose.withValues(alpha: 0.14),
    );
  }

  @override
  bool shouldRepaint(covariant _Ring old) => old.onDark != onDark;
}
