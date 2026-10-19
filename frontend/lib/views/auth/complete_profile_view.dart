import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/otp_controller.dart';
import '../../core/constants/auth_constants.dart';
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
/// a bypass number — never sees this screen. A name is the only thing an
/// account actually needs to exist; everything after this creates the account
/// and continues into the rest of the onboarding wizard (date of birth,
/// photo) before the home shell.
///
/// This is the member app, whose members are men, so it doesn't ask for a
/// gender: every signup is a male member (`user`). Hosts sign up on the
/// separate M FRND HOST app.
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

  @override
  void initState() {
    super.initState();
    // A Google / Apple signup arrives with the profile name to start from.
    _name.text = _otp.socialName ?? '';
  }

  /// A Google / Apple signup keeps its verified email (the backend ignores a
  /// typed one), so the email field is hidden for it.
  bool get _hasSocialEmail => _otp.viaSocial && _otp.socialEmail != null;

  String? get _subtitle {
    if (_otp.viaSocial) {
      // An Apple private relay address means nothing to the user; name the
      // provider instead.
      final email = _otp.socialEmail;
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

    try {
      final role = await _otp.completeSignup(
        name: _name.text.trim(),
        gender: AuthConstants.genderMale,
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
    final total = onboardingStepCountForRole(AuthConstants.roleUser);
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
