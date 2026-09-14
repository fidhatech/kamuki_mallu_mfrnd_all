import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/otp_controller.dart';
import '../../core/constants/auth_constants.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/auth_errors.dart';
import '../../core/utils/validators.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/app_text_field.dart';
import '../../core/widgets/gradient_button.dart';
import 'onboarding_dob_view.dart';
import 'phone_view.dart';
import 'widgets/auth_backdrop.dart';
import 'widgets/auth_header.dart';
import 'widgets/auth_sheet.dart';
import 'widgets/onboarding_progress.dart';

/// The wizard's first step, reached **only** when `/otp/verify` reported the
/// number as new. A returning user — and every store reviewer signing in on
/// a bypass number — never sees this screen. Name and gender are the only two
/// things an account actually needs to exist; everything after this creates
/// the account and continues into the rest of the onboarding wizard (date of
/// birth, photo, and for a creator, pricing + availability) before either
/// role reaches the home shell.
class CompleteProfileView extends StatefulWidget {
  const CompleteProfileView({super.key});

  @override
  State<CompleteProfileView> createState() => _CompleteProfileViewState();
}

class _CompleteProfileViewState extends State<CompleteProfileView> {
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final OtpController _otp = Get.find<OtpController>();

  /// The only thing the screen asks beyond a name. The account's role is
  /// derived from it — see [AuthConstants.roleForGender] — so nobody has to
  /// understand what a "service provider" is in order to sign up.
  String? _gender;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;

    final gender = _gender;
    if (gender == null) {
      AppSnackbar.error(
          context, 'Please choose whether you are a woman or a man');
      return;
    }

    try {
      final role = await _otp.completeSignup(
        name: _name.text.trim(),
        gender: gender,
        email: _email.text.trim(),
      );
      // Pushed, not offAll: the wizard lets you step back to fix an earlier
      // answer. Coming back here and tapping Continue again is harmless —
      // the account already exists, so the backend answers 409 and
      // AuthErrors.signup sends the flow back to sign-in rather than
      // double-creating anything.
      Get.to(
        () => OnboardingDobView(role: role),
        transition: Transition.rightToLeftWithFade,
        duration: const Duration(milliseconds: 420),
        curve: Curves.easeOutCubic,
      );
    } on AuthFlowException catch (e) {
      if (!mounted) return;
      AppSnackbar.error(context, e.message);
      if (e.action == AuthErrorAction.restart) {
        await _otp.reset();
        Get.offAll(() => const PhoneView());
      }
    }
  }

  Future<void> _startOver() async {
    await _otp.reset();
    Get.offAll(() => const PhoneView());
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
            title: 'Almost\nthere',
            subtitle: _otp.phone.isEmpty
                ? 'Tell us who you are'
                : 'Setting up ${_otp.phone}',
          ),
          Align(
            alignment: Alignment.bottomCenter,
            child: AuthSheet(
              maxHeightFactor: 0.76,
              child: Form(
                key: _formKey,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    OnboardingProgress(
                      step: 1,
                      total: onboardingStepCountForRole(
                        _gender == AuthConstants.genderFemale
                            ? AuthConstants.roleServiceProvider
                            : AuthConstants.roleUser,
                      ),
                    ),
                    const SizedBox(height: 18),
                    const Text('Create your profile',
                        style: AppTextStyles.heading),
                    const SizedBox(height: 6),
                    const Text(
                      'Your number is verified — a few quick steps and you\'re in.',
                      style: AppTextStyles.subheading,
                    ),
                    const SizedBox(height: 22),
                    AppTextField(
                      label: 'Full name',
                      hint: 'Your name',
                      icon: Icons.person_outline_rounded,
                      controller: _name,
                      keyboardType: TextInputType.name,
                      textInputAction: TextInputAction.next,
                      validator: Validators.name,
                    ),
                    const SizedBox(height: 18),
                    Text('I am', style: AppTextStyles.label),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: _GenderTile(
                            label: 'Woman',
                            caption: 'Take calls & earn',
                            icon: Icons.woman_rounded,
                            selected: _gender == AuthConstants.genderFemale,
                            onTap: () => setState(
                                () => _gender = AuthConstants.genderFemale),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: _GenderTile(
                            label: 'Man',
                            caption: 'Browse & connect',
                            icon: Icons.man_rounded,
                            selected: _gender == AuthConstants.genderMale,
                            onTap: () => setState(
                                () => _gender = AuthConstants.genderMale),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      _gender == AuthConstants.genderFemale
                          ? 'You\'ll get a studio: set your own rates, choose '
                              'audio or video, and keep what you earn.'
                          : 'You can\'t change this later without a new '
                              'account, so pick carefully.',
                      style: AppTextStyles.caption,
                    ),
                    const SizedBox(height: 18),
                    // Optional profile data only — it is not a credential and
                    // cannot be used to sign in.
                    AppTextField(
                      label: 'Email (optional)',
                      hint: 'you@example.com',
                      icon: Icons.mail_outline_rounded,
                      controller: _email,
                      keyboardType: TextInputType.emailAddress,
                      textInputAction: TextInputAction.done,
                      validator: Validators.optionalEmail,
                      onSubmitted: (_) => _submit(),
                    ),
                    const SizedBox(height: 28),
                    Obx(
                      () => GradientButton(
                        label: 'Continue',
                        trailingIcon: Icons.arrow_forward_rounded,
                        loading: _otp.busy.value,
                        onPressed: _otp.busy.value ? null : _submit,
                      ),
                    ),
                    const SizedBox(height: 18),
                    Center(
                      child: GestureDetector(
                        onTap: _startOver,
                        child: const Text(
                          'Use a different number',
                          style: AppTextStyles.link,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// One of the two choices on the signup sheet. It is a pair of tiles rather
/// than a dropdown because this single answer decides which half of the
/// product the account lands in, and that deserves to be visible rather than
/// collapsed behind a chevron.
class _GenderTile extends StatelessWidget {
  const _GenderTile({
    required this.label,
    required this.caption,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final String caption;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 12),
        decoration: BoxDecoration(
          color: selected ? AppColors.rose.withOpacity(0.1) : AppColors.field,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(
            color: selected ? AppColors.rose : Colors.transparent,
            width: 1.6,
          ),
        ),
        child: Column(
          children: [
            Icon(
              icon,
              size: 26,
              color: selected ? AppColors.rose : AppColors.textSecondary,
            ),
            const SizedBox(height: 8),
            Text(
              label,
              style: AppTextStyles.body.copyWith(
                fontWeight: FontWeight.w800,
                color: selected ? AppColors.rose : AppColors.textPrimary,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              caption,
              textAlign: TextAlign.center,
              style: AppTextStyles.caption,
            ),
          ],
        ),
      ),
    );
  }
}
