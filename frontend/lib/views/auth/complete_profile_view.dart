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
import 'widgets/auth_scaffold.dart';
import 'widgets/onboarding_progress.dart' show onboardingStepCountForRole;

/// The wizard's first step, reached **only** when `/otp/verify` reported the
/// number as new. A returning user — and every store reviewer signing in on
/// a bypass number — never sees this screen. Name and gender are the only two
/// things an account actually needs to exist; everything after this creates
/// the account and continues into the rest of the onboarding wizard (date of
/// birth, photo) before the home shell.
///
/// Male makes a member (`user`), female makes a host (`service_provider`) —
/// see [AuthConstants.roleForGender].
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

  /// The only thing the screen asks beyond a name. It decides the account's
  /// role — see [AuthConstants.roleForGender].
  String? _gender;

  @override
  void initState() {
    super.initState();
    // A Google signup arrives with the profile name to start from.
    _name.text = _otp.socialName ?? '';
  }

  /// A Google / Apple signup keeps its verified email (the backend ignores a
  /// typed one), so the email field is hidden for it.
  bool get _hasSocialEmail => _otp.viaSocial && _otp.socialEmail != null;

  String? get _subtitle {
    if (_otp.viaSocial) {
      final email = _otp.socialEmail;
      // An Apple private relay address means nothing to the user; name the
      // provider instead.
      return email == null || email.endsWith('@privaterelay.appleid.com')
          ? 'Signed in with ${_otp.socialProvider}'
          : 'Signed in as $email';
    }
    return _otp.phone.isEmpty ? null : 'Verified ${_otp.phone}';
  }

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
          context, 'Please choose whether you are male or female');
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
    // A host's wizard has an extra step (availability), so the count follows
    // the gender picked; before a pick it shows the member's.
    final total = onboardingStepCountForRole(
        AuthConstants.roleForGender(_gender ?? AuthConstants.genderMale));
    return AuthScaffold(
      title: 'Create your profile',
      subtitle: _subtitle,
      step: (1, total),
      footer: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Obx(
            () => GradientButton(
              label: 'Continue',
              trailingIcon: Icons.arrow_forward_rounded,
              loading: _otp.busy.value,
              onPressed: _otp.busy.value ? null : _submit,
            ),
          ),
          TextButton(
            onPressed: _startOver,
            child: Text(
              _otp.viaSocial
                  ? 'Use a different account'
                  : 'Use a different number',
              style: AppTextStyles.link,
            ),
          ),
        ],
      ),
      child: Form(
        key: _formKey,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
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
                            label: 'Male',
                            icon: Icons.man_rounded,
                            selected: _gender == AuthConstants.genderMale,
                            onTap: () => setState(
                                () => _gender = AuthConstants.genderMale),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: _GenderTile(
                            label: 'Female',
                            icon: Icons.woman_rounded,
                            selected: _gender == AuthConstants.genderFemale,
                            onTap: () => setState(
                                () => _gender = AuthConstants.genderFemale),
                          ),
                        ),
                      ],
                    ),
                    if (!_hasSocialEmail) ...[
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
                    ],
          ],
        ),
      ),
    );
  }
}

/// One of the two choices on the signup sheet.
class _GenderTile extends StatelessWidget {
  const _GenderTile({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String label;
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
          ],
        ),
      ),
    );
  }
}
