import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:get/get.dart';

/// The app's default page change: the outgoing screen fades away first, then
/// the incoming one rises a few pixels into focus — a fade-through, so the two
/// screens' contents never sit on top of each other mid-transition (the
/// overlap the old slide/fade transitions produced). Same easing and feel as
/// the admin console's route change.
///
/// Registered once on GetMaterialApp, so every navigation that doesn't name
/// its own transition gets it.
class FadeThroughTransition extends CustomTransition {
  @override
  Widget buildTransition(
    BuildContext context,
    Curve? curve,
    Alignment? alignment,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (MediaQuery.of(context).disableAnimations) return child;

    // Incoming: waits for the outgoing page to clear, then eases in.
    final enter = CurvedAnimation(parent: animation, curve: const Interval(0.3, 1, curve: Cubic(0.16, 1, 0.3, 1)));
    // Outgoing: gone within the first third.
    final exit = CurvedAnimation(parent: secondaryAnimation, curve: const Interval(0, 0.3, curve: Curves.easeIn));

    return AnimatedBuilder(
      animation: Listenable.merge([enter, exit]),
      child: child,
      builder: (context, child) {
        final inV = enter.value;
        final blur = 4 * (1 - inV);
        Widget out = Transform.translate(offset: Offset(0, 8 * (1 - inV)), child: child);
        if (blur > 0.05) out = ImageFiltered(imageFilter: ImageFilter.blur(sigmaX: blur, sigmaY: blur), child: out);
        return Opacity(opacity: (inV * (1 - exit.value)).clamp(0.0, 1.0), child: out);
      },
    );
  }
}
