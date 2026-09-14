import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/gradient_button.dart';
import '../../data/models/creator_model.dart';
import 'onboarding_availability_view.dart';
import 'widgets/auth_backdrop.dart';
import 'widgets/auth_header.dart';
import 'widgets/auth_sheet.dart';
import 'widgets/onboarding_progress.dart';

/// Wizard step 4, creators only: what a minute of you costs. Pre-filled with
/// sane starting rates rather than left at zero — a new Studio going live at
/// "free" by simple inertia is the gap this step exists to close; a creator
/// who actually wants free calls can still zero these out before continuing.
class OnboardingPricingView extends StatefulWidget {
  const OnboardingPricingView({super.key});

  @override
  State<OnboardingPricingView> createState() => _OnboardingPricingViewState();
}

class _OnboardingPricingViewState extends State<OnboardingPricingView> {
  static const _starter = CreatorPricing(
    audioPerMinute: 5,
    videoPerMinute: 8,
    chatPerMinute: 3,
    subscriptionWeekly: 49,
  );

  late CreatorPricing _pricing = _starter;

  /// Optimistic: rates are always editable later from Rates & access, so a
  /// rare save failure here costs nothing to recover from. Move on the
  /// instant the tap lands rather than freezing the wizard on a network
  /// round trip; the save runs behind it and only a real failure interrupts
  /// with a toast, wherever the user has gotten to by then.
  void _continue() {
    final pricing = _pricing;
    Get.to(
      () => const OnboardingAvailabilityView(),
      transition: Transition.rightToLeftWithFade,
      duration: const Duration(milliseconds: 420),
      curve: Curves.easeOutCubic,
    );
    Get.find<ProviderConsoleController>().savePricing(pricing).then((message) {
      if (message != null) Get.snackbar('Rates didn\'t save', message);
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.violet,
      resizeToAvoidBottomInset: false,
      body: Stack(
        children: [
          const Positioned.fill(child: AuthBackdrop()),
          const AuthHeader(
            title: 'Set your\nrates',
            subtitle: 'Change these anytime from Rates & access.',
            showBack: true,
          ),
          Align(
            alignment: Alignment.bottomCenter,
            child: AuthSheet(
              maxHeightFactor: 0.8,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const OnboardingProgress(
                    step: 4,
                    total: 5, // this step exists only for service_provider
                  ),
                  const SizedBox(height: 18),
                  const Text('What you charge', style: AppTextStyles.heading),
                  const SizedBox(height: 6),
                  const Text(
                    'Per minute for calls and chat, plus a weekly subscription.',
                    style: AppTextStyles.subheading,
                  ),
                  const SizedBox(height: 18),
                  _RateStepper(
                    icon: Icons.call_rounded,
                    label: 'Audio calls',
                    unit: '/ min',
                    value: _pricing.audioPerMinute,
                    onChanged: (v) => setState(
                      () => _pricing = _copyWith(audioPerMinute: v),
                    ),
                  ),
                  _RateStepper(
                    icon: Icons.videocam_rounded,
                    label: 'Video calls',
                    unit: '/ min',
                    value: _pricing.videoPerMinute,
                    onChanged: (v) => setState(
                      () => _pricing = _copyWith(videoPerMinute: v),
                    ),
                  ),
                  _RateStepper(
                    icon: Icons.chat_bubble_rounded,
                    label: 'Chat',
                    unit: '/ min',
                    value: _pricing.chatPerMinute,
                    onChanged: (v) => setState(
                      () => _pricing = _copyWith(chatPerMinute: v),
                    ),
                  ),
                  _RateStepper(
                    icon: Icons.workspace_premium_rounded,
                    label: 'Subscription',
                    unit: '/ week',
                    step: 5,
                    value: _pricing.subscriptionWeekly,
                    onChanged: (v) => setState(
                      () => _pricing = _copyWith(subscriptionWeekly: v),
                    ),
                  ),
                  const SizedBox(height: 8),
                  GradientButton(
                    label: 'Continue',
                    trailingIcon: Icons.arrow_forward_rounded,
                    onPressed: _continue,
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  CreatorPricing _copyWith({
    int? audioPerMinute,
    int? videoPerMinute,
    int? chatPerMinute,
    int? subscriptionWeekly,
  }) =>
      CreatorPricing(
        audioPerMinute: audioPerMinute ?? _pricing.audioPerMinute,
        videoPerMinute: videoPerMinute ?? _pricing.videoPerMinute,
        chatPerMinute: chatPerMinute ?? _pricing.chatPerMinute,
        subscriptionWeekly: subscriptionWeekly ?? _pricing.subscriptionWeekly,
        timeSlots: _pricing.timeSlots,
      );
}

class _RateStepper extends StatelessWidget {
  const _RateStepper({
    required this.icon,
    required this.label,
    required this.unit,
    required this.value,
    required this.onChanged,
    this.step = 1,
  });

  final IconData icon;
  final String label;
  final String unit;
  final int value;
  final int step;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          Container(
            height: 38,
            width: 38,
            decoration: BoxDecoration(
              color: AppColors.rose.withOpacity(0.1),
              borderRadius: BorderRadius.circular(11),
            ),
            child: Icon(icon, size: 18, color: AppColors.rose),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                Text(
                  value <= 0 ? 'Free' : '$value coins $unit',
                  style: AppTextStyles.caption,
                ),
              ],
            ),
          ),
          _RoundButton(
            icon: Icons.remove_rounded,
            onTap: value <= 0 ? null : () => onChanged(value - step),
          ),
          SizedBox(
            width: 38,
            child: Text(
              '$value',
              textAlign: TextAlign.center,
              style: AppTextStyles.body
                  .copyWith(fontWeight: FontWeight.w800, fontSize: 16),
            ),
          ),
          _RoundButton(
              icon: Icons.add_rounded, onTap: () => onChanged(value + step)),
        ],
      ),
    );
  }
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({required this.icon, required this.onTap});

  final IconData icon;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final enabled = onTap != null;
    return Material(
      color: enabled ? AppColors.surface : AppColors.divider,
      shape: const CircleBorder(),
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(7),
          child: Icon(
            icon,
            size: 16,
            color: enabled ? AppColors.textPrimary : AppColors.textSecondary,
          ),
        ),
      ),
    );
  }
}
