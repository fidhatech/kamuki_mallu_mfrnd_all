import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';
import 'package:image_picker/image_picker.dart';

import '../../controllers/otp_controller.dart';
import '../../controllers/provider_console_controller.dart';
import '../../core/constants/auth_constants.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/auth_errors.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import '../home/home_shell.dart';
import 'onboarding_pricing_view.dart';
import 'widgets/auth_backdrop.dart';
import 'widgets/auth_header.dart';
import 'widgets/auth_sheet.dart';
import 'widgets/avatar_photo_picker.dart';
import 'widgets/onboarding_progress.dart';

/// Wizard step 3: a real photo. Unlike the optional avatar the old
/// single-screen signup offered, this one gates continuing — a platform
/// built on video and calls needs a face on the other end of the connection.
class OnboardingPhotoView extends StatefulWidget {
  const OnboardingPhotoView({super.key, required this.role});

  final String role;

  @override
  State<OnboardingPhotoView> createState() => _OnboardingPhotoViewState();
}

class _OnboardingPhotoViewState extends State<OnboardingPhotoView> {
  final OtpController _otp = Get.find<OtpController>();
  File? _photo;

  bool get _isCreator => widget.role == AuthConstants.roleServiceProvider;

  Future<void> _pick() async {
    final choice = await showModalBottomSheet<ImageSourceChoice>(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => const PhotoSourceSheet(),
    );
    if (choice == null || !mounted) return;

    try {
      final picked = await ImagePicker().pickImage(
        source: choice == ImageSourceChoice.camera
            ? ImageSource.camera
            : ImageSource.gallery,
        imageQuality: 90,
      );
      if (picked != null) setState(() => _photo = File(picked.path));
    } on PlatformException catch (e) {
      if (!mounted) return;
      AppSnackbar.error(
        context,
        e.message?.isNotEmpty == true
            ? e.message!
            : 'Couldn\'t open the camera or photo library.',
      );
    }
  }

  Future<void> _continue() async {
    final photo = _photo;
    if (photo == null) {
      AppSnackbar.error(context, 'Add a photo to continue.');
      return;
    }

    // Optimistic: the picked photo is already on screen, and every step past
    // this one only ever reads whether *a* photo exists — never waits on
    // this specific upload — so there is nothing to gain by freezing the
    // wizard on it. Move on immediately; the upload finishes in the
    // background, and a failure surfaces as a toast wherever the user has
    // already gotten to rather than stalling them here.
    if (_isCreator) {
      Get.to(
        () => const OnboardingPricingView(),
        transition: Transition.rightToLeftWithFade,
        duration: const Duration(milliseconds: 420),
        curve: Curves.easeOutCubic,
      );
    } else {
      Get.offAll(
        () => const HomeShell(),
        transition: Transition.fadeIn,
        duration: const Duration(milliseconds: 480),
      );
    }

    try {
      if (_isCreator) {
        // A creator's public profile photo (ServiceProviderProfile) is what
        // every peer look-up actually resolves — see the class doc. The
        // account-level field OtpController.setPhoto writes is never
        // consulted once a ServiceProviderProfile exists, so there is
        // nothing to gain from also writing it here.
        final console = Get.find<ProviderConsoleController>();
        final message = await console.uploadPhoto(photo, isCover: false);
        if (message != null) Get.snackbar('Photo didn\'t save', message);
      } else {
        await _otp.setPhoto(photo);
      }
    } on AuthFlowException catch (e) {
      Get.snackbar('Photo didn\'t save', e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.violet,
      resizeToAvoidBottomInset: false,
      body: Stack(
        children: [
          const Positioned.fill(child: AuthBackdrop()),
          AuthHeader(
            title: 'Show your\nface',
            subtitle: _isCreator
                ? 'This is what people see before they call or subscribe.'
                : 'Helps creators know who they\'re talking to.',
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
                  OnboardingProgress(
                    step: 3,
                    total: onboardingStepCountForRole(widget.role),
                  ),
                  const SizedBox(height: 22),
                  const Text('Add a profile photo',
                      style: AppTextStyles.heading),
                  const SizedBox(height: 6),
                  const Text(
                    'A clear photo of your face — no logos, no group shots.',
                    style: AppTextStyles.subheading,
                  ),
                  const SizedBox(height: 24),
                  Center(child: AvatarPicker(photo: _photo, onTap: _pick)),
                  const SizedBox(height: 28),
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
}
