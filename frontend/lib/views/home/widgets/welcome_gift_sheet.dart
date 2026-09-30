import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/motion/blur_fade.dart';
import '../../../core/motion/count_up.dart';
import '../../../core/motion/particles.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';

/// The welcome bonus, celebrated once: a brand-new account lands on the home
/// screen to a sheet where its free coins count up over drifting petals.
///
/// The signup response says how many coins were credited; [pending] holds that
/// until the home shell is on screen (after onboarding), then it's cleared so
/// the moment never repeats. A push can't do this job — a fresh install has no
/// registered device yet.
class WelcomeGift {
  WelcomeGift._();

  static int pending = 0;

  static Future<void> maybeShow(BuildContext context) async {
    final coins = pending;
    pending = 0;
    if (coins <= 0) return;
    HapticFeedback.mediumImpact();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _Sheet(coins: coins),
    );
  }
}

class _Sheet extends StatelessWidget {
  const _Sheet({required this.coins});
  final int coins;

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.of(context).padding.bottom;
    return ClipRRect(
      borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
      child: Container(
        decoration: const BoxDecoration(gradient: AppColors.auroraGradient),
        child: Stack(
          children: [
            const Positioned.fill(child: DriftingParticles(count: 34, speed: 14, maxRadius: 2.2)),
            Padding(
              padding: EdgeInsets.fromLTRB(28, 14, 28, 24 + bottom),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 40,
                    height: 4,
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.35),
                      borderRadius: BorderRadius.circular(2),
                    ),
                  ),
                  const SizedBox(height: 32),
                  BlurFade(
                    child: Container(
                      width: 64,
                      height: 64,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: Colors.white.withValues(alpha: 0.14),
                        border: Border.all(color: Colors.white.withValues(alpha: 0.28)),
                      ),
                      child: const Icon(Icons.card_giftcard_rounded, color: Colors.white, size: 30),
                    ),
                  ),
                  const SizedBox(height: 22),
                  BlurFade(
                    delay: const Duration(milliseconds: 120),
                    child: Text('A welcome gift', style: AppTextStyles.display.copyWith(fontSize: 28)),
                  ),
                  const SizedBox(height: 18),
                  BlurFade(
                    delay: const Duration(milliseconds: 220),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.baseline,
                      textBaseline: TextBaseline.alphabetic,
                      children: [
                        CountUp(
                          value: coins,
                          style: AppTextStyles.wordmark.copyWith(fontSize: 64, height: 1),
                        ),
                        const SizedBox(width: 10),
                        Text(
                          'coins',
                          style: AppTextStyles.body.copyWith(color: Colors.white.withValues(alpha: 0.8), fontSize: 17),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  BlurFade(
                    delay: const Duration(milliseconds: 320),
                    child: Text(
                      'Already in your wallet.',
                      textAlign: TextAlign.center,
                      style: AppTextStyles.subheading.copyWith(color: Colors.white.withValues(alpha: 0.82)),
                    ),
                  ),
                  const SizedBox(height: 30),
                  BlurFade(
                    delay: const Duration(milliseconds: 420),
                    child: SizedBox(
                      width: double.infinity,
                      height: 52,
                      child: FilledButton(
                        style: FilledButton.styleFrom(
                          backgroundColor: Colors.white,
                          foregroundColor: AppColors.roseText,
                          shape: const StadiumBorder(),
                          textStyle: AppTextStyles.button,
                        ),
                        onPressed: () => Navigator.of(context).pop(),
                        child: const Text('Start exploring'),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
