import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';

/// One destination in the bottom bar.
class NavDestination {
  const NavDestination(this.icon, this.label);
  final IconData icon;
  final String label;
}

/// The floating bottom bar: a capsule where every destination shows its icon
/// *and* its label, and a rose pill travels to the one you pick.
///
/// The pill moves like liquid rather than sliding rigid: its leading edge
/// sets off first and its trailing edge follows, so it stretches toward the
/// new tab and settles into it — a tab change reads as one continuous motion.
///
/// The destinations are passed in rather than hardcoded because the user and
/// creator sides of the app have different tabs.
class AppBottomNav extends StatefulWidget {
  const AppBottomNav({
    super.key,
    required this.currentIndex,
    required this.destinations,
    required this.onTap,
  });

  final int currentIndex;
  final List<NavDestination> destinations;
  final ValueChanged<int> onTap;

  @override
  State<AppBottomNav> createState() => _AppBottomNavState();
}

class _AppBottomNavState extends State<AppBottomNav> {
  static const _fast = Duration(milliseconds: 260);
  static const _slow = Duration(milliseconds: 520);
  static const _ease = Cubic(0.16, 1, 0.3, 1);
  static const _inset = 6.0;

  bool _movingRight = true;

  @override
  void didUpdateWidget(covariant AppBottomNav old) {
    super.didUpdateWidget(old);
    if (old.currentIndex != widget.currentIndex) {
      _movingRight = widget.currentIndex > old.currentIndex;
    }
  }

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    final n = widget.destinations.length;

    return SafeArea(
      top: false,
      child: Container(
        margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        height: 68,
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(28),
          border: Border.all(color: AppColors.fieldBorder.withValues(alpha: AppColors.dark ? 1 : 0.7)),
          boxShadow: [
            BoxShadow(
              color: (AppColors.dark ? Colors.black : AppColors.plum).withValues(alpha: AppColors.dark ? 0.4 : 0.12),
              blurRadius: 28,
              offset: const Offset(0, 10),
            ),
          ],
        ),
        child: LayoutBuilder(
          builder: (context, box) {
            final slot = box.maxWidth / n;
            final left = slot * widget.currentIndex + _inset;
            final right = slot * (n - 1 - widget.currentIndex) + _inset;
            Duration d(bool leading) => still ? Duration.zero : (leading ? _fast : _slow);

            return Stack(
              children: [
                // Two edges, two speeds: whichever edge faces the direction of
                // travel is the fast one.
                TweenAnimationBuilder<double>(
                  tween: Tween(end: left),
                  duration: d(!_movingRight),
                  curve: _ease,
                  builder: (_, l, __) => TweenAnimationBuilder<double>(
                    tween: Tween(end: right),
                    duration: d(_movingRight),
                    curve: _ease,
                    builder: (_, r, __) => Positioned(
                      left: l,
                      right: r,
                      top: _inset,
                      bottom: _inset,
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: AppColors.brandGradient,
                          borderRadius: BorderRadius.circular(22),
                          boxShadow: [
                            BoxShadow(color: AppColors.brand.withValues(alpha: 0.35), blurRadius: 14, offset: const Offset(0, 4)),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
                Row(
                  children: [
                    for (var i = 0; i < n; i++)
                      Expanded(
                        child: _NavButton(
                          item: widget.destinations[i],
                          selected: i == widget.currentIndex,
                          onTap: () {
                            if (i != widget.currentIndex) HapticFeedback.selectionClick();
                            widget.onTap(i);
                          },
                        ),
                      ),
                  ],
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _NavButton extends StatelessWidget {
  const _NavButton({required this.item, required this.selected, required this.onTap});

  final NavDestination item;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    final color = selected ? Colors.white : AppColors.textSecondary;
    return Semantics(
      selected: selected,
      button: true,
      label: item.label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            // Keyed on selection so the pop replays each time a tab is picked:
            // a quick overshoot, then rest.
            TweenAnimationBuilder<double>(
              key: ValueKey(selected),
              tween: Tween(begin: selected && !still ? 0.0 : 1.0, end: 1.0),
              duration: const Duration(milliseconds: 520),
              curve: Curves.elasticOut,
              builder: (_, t, child) => Transform.scale(scale: selected ? 0.8 + 0.2 * t : 1, child: child),
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 200),
                child: Icon(item.icon, key: ValueKey(selected), size: 22, color: color),
              ),
            ),
            const SizedBox(height: 4),
            AnimatedDefaultTextStyle(
              duration: const Duration(milliseconds: 220),
              style: TextStyle(
                fontFamily: AppTextStyles.sans,
                fontSize: 11,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                color: color,
              ),
              child: Text(item.label, maxLines: 1, overflow: TextOverflow.fade, softWrap: false),
            ),
          ],
        ),
      ),
    );
  }
}
