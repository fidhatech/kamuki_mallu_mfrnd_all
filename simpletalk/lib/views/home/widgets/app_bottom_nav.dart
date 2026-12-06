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

/// The floating bottom bar: an ink capsule — the logo's speech-bubble black,
/// in both themes — where the picked destination opens into a green pill with
/// its label, and every other destination is an icon alone.
///
/// The picked slot is wider than the rest, and every slot animates its width,
/// so a tab change reads as the pill flowing from one place to the next while
/// its neighbours make room.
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

  static const _ease = Cubic(0.16, 1, 0.3, 1);

  /// Share of the bar the picked destination takes.
  static const _selectedShare = 0.34;

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    final n = destinations.length;

    return SafeArea(
      top: false,
      child: Container(
        margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        height: 64,
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          color: AppColors.dark ? const Color(0xFF1A221E) : AppColors.ink,
          borderRadius: BorderRadius.circular(32),
          border: AppColors.dark ? Border.all(color: AppColors.fieldBorder) : null,
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: AppColors.dark ? 0.45 : 0.22),
              blurRadius: 24,
              offset: const Offset(0, 10),
            ),
          ],
        ),
        child: LayoutBuilder(
          builder: (context, box) {
            final wide = box.maxWidth * _selectedShare;
            final narrow = (box.maxWidth - wide) / (n - 1);
            return Row(
              children: [
                for (var i = 0; i < n; i++)
                  AnimatedContainer(
                    duration: still ? Duration.zero : const Duration(milliseconds: 420),
                    curve: _ease,
                    width: i == currentIndex ? wide : narrow,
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
    final d = still ? Duration.zero : const Duration(milliseconds: 320);
    final color = selected ? AppColors.ink : Colors.white.withValues(alpha: 0.6);
    return Semantics(
      selected: selected,
      button: true,
      label: item.label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: AnimatedContainer(
          duration: d,
          curve: Curves.easeOutCubic,
          margin: const EdgeInsets.symmetric(horizontal: 2),
          decoration: BoxDecoration(
            color: selected ? AppColors.brand : Colors.transparent,
            borderRadius: BorderRadius.circular(24),
            boxShadow: selected
                ? [BoxShadow(color: AppColors.brand.withValues(alpha: 0.35), blurRadius: 14, offset: const Offset(0, 3))]
                : const [],
          ),
          // Clipped so the label can be cut off cleanly while the slot is
          // still growing, rather than overflowing for a frame.
          clipBehavior: Clip.hardEdge,
          child: Center(
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(item.icon, size: 22, color: color),
                if (selected)
                  Flexible(
                    child: Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: Text(
                        item.label,
                        maxLines: 1,
                        overflow: TextOverflow.clip,
                        softWrap: false,
                        style: TextStyle(
                          fontFamily: AppTextStyles.sans,
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: color,
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
