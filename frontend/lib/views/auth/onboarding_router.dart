import 'package:flutter/widgets.dart';
import 'package:get/get.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/constants/auth_constants.dart';
import '../../data/models/user_model.dart';
import '../home/home_shell.dart';
import 'onboarding_availability_view.dart';
import 'onboarding_dob_view.dart';
import 'onboarding_photo_view.dart';
import 'onboarding_pricing_view.dart';

/// Decides where a signed-in account belongs: the home shell if the wizard
/// is done, or the first step it hasn't finished if not.
///
/// Every entry point into an already-authenticated session — a returning
/// user's OTP verify, and a restored session on cold start — routes through
/// here, so a wizard interrupted at any point (the app killed, a network
/// drop) picks back up exactly where it left off rather than skipping ahead
/// or starting over.
class OnboardingRouter {
  OnboardingRouter._();

  static Future<Widget> resume(UserModel user) async {
    if (user.profileComplete) return const HomeShell();

    if (user.role != AuthConstants.roleServiceProvider) {
      if (user.dateOfBirth == null) {
        return OnboardingDobView(role: user.role);
      }
      return OnboardingPhotoView(role: user.role);
    }

    // A creator's date of birth, photo and onboarded flag all live on
    // ServiceProviderProfile, not on the account — fetch it to find out
    // which of the three remaining steps is first-missing.
    final console = Get.find<ProviderConsoleController>();
    await console.load();
    final profile = console.profile.value;

    if (profile == null || profile.dateOfBirth == null) {
      return const OnboardingDobView(role: AuthConstants.roleServiceProvider);
    }
    if (profile.profilePhotoId == null) {
      return const OnboardingPhotoView(role: AuthConstants.roleServiceProvider);
    }
    if (!profile.onboarded) {
      return const OnboardingPricingView();
    }
    // profile.onboarded but user.profileComplete was false: the two must
    // have been read a moment apart (e.g. `onboarded` just flipped from
    // another device). Availability is the last step either way.
    return const OnboardingAvailabilityView();
  }
}
