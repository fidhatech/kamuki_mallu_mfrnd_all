import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

/// The theme change as a circle of the new palette spreading out from the
/// finger that asked for it — the app's port of the admin console's Magic UI
/// `animated-theme-toggler`.
///
/// How: the current frame is snapshotted and laid over the app, the theme is
/// switched underneath it, and a growing hole is cut in the snapshot. Nothing
/// is re-laid-out mid-animation; it's one image and one clip, so it stays
/// smooth however heavy the screen is. Instant under "remove animations".
class ThemeReveal extends StatefulWidget {
  const ThemeReveal({super.key, required this.child});

  final Widget child;

  static _ThemeRevealState? _current;

  /// Runs [apply] (the actual theme switch) behind a reveal from [origin],
  /// or from the screen's centre when there's no finger to start from.
  static Future<void> run(Offset? origin, VoidCallback apply) async {
    final state = _current;
    if (state == null || !state.mounted) return apply();
    await state._run(origin, apply);
  }

  @override
  State<ThemeReveal> createState() => _ThemeRevealState();
}

class _ThemeRevealState extends State<ThemeReveal> with SingleTickerProviderStateMixin {
  final _boundary = GlobalKey();
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 700));
  late final Animation<double> _t = CurvedAnimation(parent: _c, curve: Curves.easeInOutCubic);
  ui.Image? _snapshot;
  Offset _origin = Offset.zero;

  @override
  void initState() {
    super.initState();
    ThemeReveal._current = this;
  }

  @override
  void dispose() {
    if (ThemeReveal._current == this) ThemeReveal._current = null;
    _c.dispose();
    _snapshot?.dispose();
    super.dispose();
  }

  Future<void> _run(Offset? origin, VoidCallback apply) async {
    final media = MediaQuery.of(context);
    final boundary = _boundary.currentContext?.findRenderObject() as RenderRepaintBoundary?;
    if (media.disableAnimations || boundary == null || _c.isAnimating) return apply();

    final image = await boundary.toImage(pixelRatio: media.devicePixelRatio);
    if (!mounted) {
      image.dispose();
      return apply();
    }
    setState(() {
      _snapshot = image;
      _origin = origin ?? media.size.center(Offset.zero);
    });
    apply();
    await _c.forward(from: 0);
    if (!mounted) return;
    setState(() => _snapshot = null);
    image.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final shot = _snapshot;
    return Stack(
      textDirection: TextDirection.ltr,
      children: [
        RepaintBoundary(key: _boundary, child: widget.child),
        if (shot != null)
          Positioned.fill(
            child: IgnorePointer(
              child: AnimatedBuilder(
                animation: _t,
                builder: (_, child) => ClipPath(
                  clipper: _HoleClipper(_origin, _t.value),
                  child: child,
                ),
                child: RawImage(image: shot, fit: BoxFit.fill),
              ),
            ),
          ),
      ],
    );
  }
}

/// Everything except a circle at [center] whose radius grows with [t] until
/// it covers the farthest corner.
class _HoleClipper extends CustomClipper<Path> {
  _HoleClipper(this.center, this.t);

  final Offset center;
  final double t;

  @override
  Path getClip(Size size) {
    final far = [Offset.zero, Offset(size.width, 0), Offset(0, size.height), Offset(size.width, size.height)]
        .map((c) => (c - center).distance)
        .reduce(math.max);
    return Path.combine(
      PathOperation.difference,
      Path()..addRect(Offset.zero & size),
      Path()..addOval(Rect.fromCircle(center: center, radius: far * t)),
    );
  }

  @override
  bool shouldReclip(_HoleClipper old) => old.t != t || old.center != center;
}
