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

/// The docked bottom bar: a full-width sheet anchored to the bottom edge with
/// rounded top corners. Idle destinations are a quiet icon; the picked one
/// lifts into a rose bubble and shows its label underneath.
///
/// Only the selected destination carries a label, which is what lets five of
/// them fit a 320dp screen at a large text size.
///
/// The destinations are passed in rather than hardcoded because the user and
/// creator sides of the app have different tabs.
class AppBottomNav extends StatelessWidget {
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
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(26)),
        border: Border(
          top: BorderSide(color: AppColors.fieldBorder.withValues(alpha: AppColors.dark ? 1 : 0.6)),
        ),
        boxShadow: [
          BoxShadow(
            color: (AppColors.dark ? Colors.black : AppColors.plum).withValues(alpha: AppColors.dark ? 0.45 : 0.10),
            blurRadius: 24,
            offset: const Offset(0, -6),
          ),
        ],
      ),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 70,
          child: Row(
            children: [
              for (var i = 0; i < destinations.length; i++)
                Expanded(
                  child: _NavButton(
                    item: destinations[i],
                    selected: i == currentIndex,
                    onTap: () {
                      if (i != currentIndex) HapticFeedback.selectionClick();
                      onTap(i);
                    },
                  ),
                ),
            ],
          ),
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

  static const _ease = Cubic(0.34, 1.4, 0.64, 1);

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    final d = still ? Duration.zero : const Duration(milliseconds: 380);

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
            AnimatedSlide(
              offset: selected ? const Offset(0, -0.12) : Offset.zero,
              duration: d,
              curve: _ease,
              child: SizedBox(
                height: 40,
                width: 40,
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    // The bubble grows out of the icon rather than being
                    // tweened between two decorations.
                    AnimatedScale(
                      scale: selected ? 1 : 0.4,
                      duration: d,
                      curve: _ease,
                      child: AnimatedOpacity(
                        opacity: selected ? 1 : 0,
                        duration: d,
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            gradient: AppColors.brandGradient,
                            boxShadow: [
                              BoxShadow(color: AppColors.brand.withValues(alpha: 0.38), blurRadius: 14, offset: const Offset(0, 5)),
                            ],
                          ),
                          child: const SizedBox.expand(),
                        ),
                      ),
                    ),
                    Icon(
                      item.icon,
                      size: selected ? 21 : 23,
                      color: selected ? Colors.white : AppColors.textSecondary.withValues(alpha: 0.8),
                    ),
                  ],
                ),
              ),
            ),
            // The label only exists for the picked destination, and is scaled
            // down rather than clipped when a large text size would overflow.
            AnimatedSize(
              duration: d,
              curve: Curves.easeOutCubic,
              child: selected
                  ? Padding(
                      padding: const EdgeInsets.only(top: 1, left: 2, right: 2),
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          item.label,
                          maxLines: 1,
                          style: TextStyle(
                            fontFamily: AppTextStyles.sans,
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: AppColors.roseText,
                          ),
                        ),
                      ),
                    )
                  : const SizedBox(width: double.infinity),
            ),
          ],
        ),
      ),
    );
  }
}
