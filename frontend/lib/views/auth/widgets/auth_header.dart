import 'package:flutter/material.dart';

import '../../../core/constants/app_branding.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/brand_logo.dart';

/// The brand block at the top of every auth screen: app mark, wordmark, a
/// trust pill and the screen's own title.
///
/// Transparent by design — it is laid over [AuthBackdrop], which owns the
/// gradient, so all three auth screens share one continuous background instead
/// of each painting its own band.
class AuthHeader extends StatelessWidget {
  const AuthHeader({
    super.key,
    required this.title,
    required this.subtitle,
    this.showBack = false,
    this.showBadge = false,
  });

  final String title;
  final String subtitle;
  final bool showBack;

  /// The "verified members only" pill. Shown on the entry screen, where it
  /// answers the question a new user actually has, and hidden deeper in the
  /// flow where it would just be noise.
  final bool showBadge;

  @override
  Widget build(BuildContext context) {
    // The card below only leaves so much room. On a short phone the badge is
    // the first thing to go and the title comes down a size, rather than the
    // whole block sliding under the card.
    final media = MediaQuery.of(context);
    final tall = media.size.height >= 780;
    // With the keyboard up the card rises over this block anyway, and the
    // white app tile pokes back out through the card's rounded corner. Fading
    // out is both tidier and one less thing on screen while typing.
    final hidden = media.viewInsets.bottom > 0;

    return IgnorePointer(
      ignoring: hidden,
      child: AnimatedOpacity(
        duration: const Duration(milliseconds: 200),
        opacity: hidden ? 0 : 1,
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(26, 6, 26, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (showBack)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: _CircleButton(
                        icon: Icons.arrow_back_rounded,
                        onTap: () => Navigator.of(context).maybePop(),
                      ),
                    ),
                  ),
                const Row(
                  children: [
                    BrandLogo(size: 52, onBrand: true),
                    SizedBox(width: 14),
                    // Flexible, not fixed: on a 320dp screen the wordmark has
                    // to shrink rather than push the row off-screen.
                    Flexible(child: BrandWordmark(fontSize: 26)),
                  ],
                ),
                SizedBox(height: tall ? 22 : 16),
                Text(
                  title,
                  style: AppTextStyles.display.copyWith(
                    fontSize: tall ? 34 : 29,
                    shadows: [
                      BoxShadow(
                        color: AppColors.plum.withOpacity(0.28),
                        blurRadius: 18,
                        offset: const Offset(0, 6),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  subtitle,
                  style: AppTextStyles.subheading.copyWith(
                    fontSize: 15,
                    color: Colors.white.withOpacity(0.88),
                  ),
                ),
                if (showBadge && tall) ...[
                  const SizedBox(height: 14),
                  // On its own line rather than beside the wordmark: side by side
                  // they do not both fit a small phone.
                  const Align(
                      alignment: Alignment.centerLeft, child: _TrustPill()),
                ],
                const SizedBox(height: 18),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Frosted pill carrying the one-line reassurance from [AppBranding.badge].
class _TrustPill extends StatelessWidget {
  const _TrustPill();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: Colors.white.withOpacity(0.18),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: Colors.white.withOpacity(0.32)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.verified_rounded, size: 14, color: Colors.white),
          const SizedBox(width: 5),
          // Shrinks rather than overflows when the user runs a large system
          // text size on a narrow screen.
          Flexible(
            child: Text(
              AppBranding.badge,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.1,
                color: Colors.white.withOpacity(0.95),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _CircleButton extends StatelessWidget {
  const _CircleButton({required this.icon, required this.onTap});
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white.withOpacity(0.18),
      shape: CircleBorder(
        side: BorderSide(color: Colors.white.withOpacity(0.3)),
      ),
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(9),
          child: Icon(icon, color: Colors.white, size: 22),
        ),
      ),
    );
  }
}
