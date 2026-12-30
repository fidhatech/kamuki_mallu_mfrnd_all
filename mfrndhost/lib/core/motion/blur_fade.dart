import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

/// Content that comes into focus as it arrives: fades in, rises a few pixels
/// and un-blurs — the app's port of Magic UI's `blur-fade`, the entrance the
/// admin console gives its sign-in form. Stagger a column of these with
/// [delay] for one orchestrated reveal rather than scattered effects.
///
/// The blur is dropped once it reaches zero, so a settled screen carries no
/// filter cost. Appears instantly under the system "remove animations"
/// setting.
class BlurFade extends StatefulWidget {
  const BlurFade({
    super.key,
    required this.child,
    this.delay = Duration.zero,
    this.duration = const Duration(milliseconds: 520),
    this.offset = 10,
    this.blur = 6,
  });

  final Widget child;
  final Duration delay;
  final Duration duration;

  /// How far below its resting place the child starts, in logical pixels.
  final double offset;

  /// Starting blur sigma.
  final double blur;

  @override
  State<BlurFade> createState() => _BlurFadeState();
}

class _BlurFadeState extends State<BlurFade> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: widget.duration);
  late final Animation<double> _t = CurvedAnimation(parent: _c, curve: const Cubic(0.16, 1, 0.3, 1));
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (MediaQuery.of(context).disableAnimations) {
      _c.value = 1;
    } else {
      Future.delayed(widget.delay, () {
        if (mounted) _c.forward();
      });
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _t,
      child: widget.child,
      builder: (context, child) {
        final v = _t.value;
        final sigma = widget.blur * (1 - v);
        Widget out = Transform.translate(offset: Offset(0, widget.offset * (1 - v)), child: child);
        if (sigma > 0.05) {
          out = ImageFiltered(imageFilter: ImageFilter.blur(sigmaX: sigma, sigmaY: sigma), child: out);
        }
        return Opacity(opacity: v, child: out);
      },
    );
  }
}
