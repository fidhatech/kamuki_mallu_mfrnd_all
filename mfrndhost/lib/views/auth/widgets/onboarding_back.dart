import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../controllers/auth_controller.dart';
import '../../../controllers/otp_controller.dart';
import '../phone_view.dart';

/// Back, for an onboarding step (date of birth → photo → availability).
///
/// The account already exists by the time any of these steps shows, so there
/// is no signup screen to return to. With an earlier step underneath, back
/// simply returns to it. On the first step — or whenever the wizard was
/// resumed after sign-in or a restart, which makes the current step the only
/// route — back offers to leave setup: that signs out and returns to the phone
/// screen, and signing in again resumes exactly where this left off.
Future<void> onboardingBack(BuildContext context) async {
  final navigator = Navigator.of(context);
  if (navigator.canPop()) {
    navigator.pop();
    return;
  }

  final leave = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('Leave setup?'),
      content: const Text(
        'You\'ll be signed out. Sign in again with your number to carry on '
        'from this step.',
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(false),
          child: const Text('Stay'),
        ),
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(true),
          child: const Text('Leave'),
        ),
      ],
    ),
  );
  if (leave != true) return;

  if (Get.isRegistered<OtpController>()) await Get.find<OtpController>().reset();
  await Get.find<AuthController>().logout();
  Get.offAll(() => const PhoneView());
}
