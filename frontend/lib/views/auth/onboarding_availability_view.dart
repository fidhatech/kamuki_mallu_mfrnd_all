import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/gradient_button.dart';
import '../home/home_shell.dart';
import 'widgets/auth_backdrop.dart';
import 'widgets/auth_header.dart';
import 'widgets/auth_sheet.dart';
import 'widgets/onboarding_progress.dart';

/// Wizard step 5, the last one: confirm you're actually open for business.
/// Both default on — most creators want to be reachable immediately — but
/// showing the switches, rather than silently assuming, is what turns this
/// into a deliberate choice instead of a default nobody looked at.
class OnboardingAvailabilityView extends StatefulWidget {
  const OnboardingAvailabilityView({super.key});

  @override
  State<OnboardingAvailabilityView> createState() =>
      _OnboardingAvailabilityViewState();
}

class _OnboardingAvailabilityViewState
    extends State<OnboardingAvailabilityView> {
  bool _calls = true;
  bool _chats = true;

  /// Optimistic, like every step before it: both switches are always
  /// editable later, and a rare failure here just means the wizard offers
  /// this step again on the next login (`onboarded` never got set) — no
  /// worse than the wait would have been, and the common case feels instant.
  void _finish() {
    final calls = _calls;
    final chats = _chats;
    Get.offAll(
      () => const HomeShell(),
      transition: Transition.fadeIn,
      duration: const Duration(milliseconds: 480),
    );

    final console = Get.find<ProviderConsoleController>();
    console.setAvailability(audio: calls, video: calls, chats: chats).then((
      availabilityError,
    ) {
      if (availabilityError != null) {
        Get.snackbar('Availability didn\'t save', availabilityError);
        return;
      }
      console.completeOnboarding().then((onboardingError) {
        if (onboardingError != null) {
          Get.snackbar('Couldn\'t finish setup', onboardingError);
        }
      });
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
            title: 'Open for\nbusiness',
            subtitle: 'One last thing before your Studio goes live.',
            showBack: true,
          ),
          Align(
            alignment: Alignment.bottomCenter,
            child: AuthSheet(
              maxHeightFactor: 0.66,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const OnboardingProgress(step: 5, total: 5),
                  const SizedBox(height: 18),
                  const Text('You\'re accepting', style: AppTextStyles.heading),
                  const SizedBox(height: 6),
                  const Text(
                    'Turn either off for now — you can flip these anytime.',
                    style: AppTextStyles.subheading,
                  ),
                  const SizedBox(height: 20),
                  _AvailabilityRow(
                    icon: Icons.call_rounded,
                    title: 'Calls',
                    subtitle: 'Audio and video, billed per minute',
                    value: _calls,
                    onChanged: (v) => setState(() => _calls = v),
                  ),
                  const SizedBox(height: 10),
                  _AvailabilityRow(
                    icon: Icons.chat_bubble_rounded,
                    title: 'Chats',
                    subtitle: 'Timed sessions, billed per minute',
                    value: _chats,
                    onChanged: (v) => setState(() => _chats = v),
                  ),
                  const SizedBox(height: 26),
                  GradientButton(
                    label: 'Go live',
                    trailingIcon: Icons.rocket_launch_rounded,
                    onPressed: _finish,
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _AvailabilityRow extends StatelessWidget {
  const _AvailabilityRow({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.value,
    required this.onChanged,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final bool value;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          Container(
            height: 40,
            width: 40,
            decoration: BoxDecoration(
              color: AppColors.rose.withOpacity(0.1),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, size: 19, color: AppColors.rose),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                Text(subtitle, style: AppTextStyles.caption),
              ],
            ),
          ),
          Switch(
            value: value,
            onChanged: onChanged,
            activeTrackColor: AppColors.rose,
          ),
        ],
      ),
    );
  }
}
