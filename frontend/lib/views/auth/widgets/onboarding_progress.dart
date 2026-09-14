import 'package:flutter/material.dart';

import '../../../core/constants/auth_constants.dart';
import '../../../core/theme/app_colors.dart';

/// A `user` finishes at the photo (3 steps); a `service_provider` goes on to
/// confirm pricing and availability (5) — the one place that count is decided,
/// so every step screen agrees on the same total.
int onboardingStepCountForRole(String role) =>
    role == AuthConstants.roleServiceProvider ? 5 : 3;

/// The wizard's own "you are here" — a real sequence, so a segmented track
/// earns its place. Each segment fills as its step is passed; the current one
/// eases in rather than snapping, so moving forward always feels like
/// motion rather than a screen swap.
class OnboardingProgress extends StatelessWidget {
  const OnboardingProgress({
    super.key,
    required this.step,
    required this.total,
  });

  /// 1-indexed: the step currently on screen.
  final int step;
  final int total;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        for (var i = 0; i < total; i++) ...[
          if (i > 0) const SizedBox(width: 6),
          Expanded(
            child: TweenAnimationBuilder<double>(
              duration: const Duration(milliseconds: 420),
              curve: Curves.easeOutCubic,
              tween: Tween(end: i < step ? 1.0 : 0.0),
              builder: (context, fill, _) => Stack(
                children: [
                  Container(
                    height: 5,
                    decoration: BoxDecoration(
                      color: AppColors.divider,
                      borderRadius: BorderRadius.circular(3),
                    ),
                  ),
                  FractionallySizedBox(
                    widthFactor: fill,
                    child: Container(
                      height: 5,
                      decoration: BoxDecoration(
                        gradient: AppColors.brandGradient,
                        borderRadius: BorderRadius.circular(3),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }
}
