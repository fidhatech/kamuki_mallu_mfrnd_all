import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/otp_controller.dart';
import '../../core/auth/google_auth_service.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/auth_errors.dart';
import '../../core/utils/validators.dart';
import '../../core/widgets/app_phone_field.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/motion/orbit.dart';
import '../../core/widgets/brand_logo.dart';
import '../../core/widgets/gradient_button.dart';
import 'complete_profile_view.dart';
import 'onboarding_router.dart';
import 'otp_view.dart';
import 'widgets/auth_scaffold.dart';
import 'widgets/google_sign_in_button.dart';

/// The single entry point into the app.
///
/// There is deliberately no "Log in" / "Sign up" split: the request step
/// answers identically for registered, unregistered and bypass numbers, so
/// whether an account exists is only known after the code is verified — and
/// that is what stops anyone enumerating the user base from an
/// unauthenticated endpoint. "Continue with Google" is the other way in and
/// joins the same signup step for a new account.
class PhoneView extends StatefulWidget {
  const PhoneView({super.key});

  @override
  State<PhoneView> createState() => _PhoneViewState();
}

class _PhoneViewState extends State<PhoneView> {
  final _formKey = GlobalKey<FormState>();
  final _phone = TextEditingController();
  final OtpController _otp = Get.find<OtpController>();

  DialCode _dialCode = DialCode.india;
  String? _serverError;

  /// True while the shared [OtpController.busy] belongs to Google sign-in, so
  /// only that button shows a spinner.
  bool _googleBusy = false;

  @override
  void initState() {
    super.initState();
    // Fetched once when the flow opens so the code screen can render its
    // fallback buttons from what the server actually has configured.
    _otp.loadChannels();
  }

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    setState(() => _serverError = null);
    if (!_formKey.currentState!.validate()) return;

    final e164 = Validators.toE164(_dialCode.code, _phone.text);

    // A challenge already open for this exact number is still good: reuse it
    // rather than spend another of the five requests allowed per hour.
    final existing = _otp.challenge.value;
    if (existing != null &&
        existing.phone == e164 &&
        !existing.isExpired &&
        existing.expiresAt.difference(DateTime.now()).inSeconds > 30) {
      Get.to(() => const OtpView());
      return;
    }

    try {
      await _otp.requestCode(e164);
      if (!mounted) return;
      Get.to(() => const OtpView());
    } on AuthFlowException catch (e) {
      if (!mounted) return;
      if (e.action == AuthErrorAction.inlinePhone) {
        setState(() => _serverError = e.message);
      } else {
        AppSnackbar.error(context, e.message);
      }
    }
  }

  Future<void> _google() async {
    FocusScope.of(context).unfocus();
    setState(() {
      _serverError = null;
      _googleBusy = true;
    });
    try {
      final outcome = await _otp.signInWithGoogle();
      if (!mounted || outcome == null) return;
      if (outcome == OtpOutcome.signedIn) {
        // Same as a returning phone account: resume whatever onboarding step
        // is still missing.
        final user = Get.find<AuthController>().user.value!;
        final destination = await OnboardingRouter.resume(user);
        if (!mounted) return;
        Get.offAll(() => destination);
      } else {
        Get.to(() => const CompleteProfileView());
      }
    } on AuthFlowException catch (e) {
      if (!mounted) return;
      AppSnackbar.error(context, e.message);
    } finally {
      if (mounted) setState(() => _googleBusy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AuthScaffold(
      // The one bit of theatre on the entry screen: the mark with a call, a
      // chat and a heart orbiting it. Folds away the moment the keyboard opens.
      hero: const Padding(
        padding: EdgeInsets.fromLTRB(0, 20, 0, 12),
        child: OrbitingMark(child: BrandLogo(size: 108)),
      ),
      title: 'What\'s your number?',
      subtitle: 'We\'ll text you a code. No password needed.',
      footer: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Obx(
            () => GradientButton(
              label: 'Continue',
              trailingIcon: Icons.arrow_forward_rounded,
              loading: _otp.busy.value && !_googleBusy,
              onPressed: _otp.busy.value ? null : _submit,
            ),
          ),
          if (GoogleAuthService.isSupported) ...[
            const SizedBox(height: 14),
            Row(
              children: [
                const Expanded(child: Divider()),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  child: Text('or', style: AppTextStyles.caption),
                ),
                const Expanded(child: Divider()),
              ],
            ),
            const SizedBox(height: 14),
            Obx(
              () => GoogleSignInButton(
                loading: _otp.busy.value && _googleBusy,
                onPressed: _otp.busy.value ? null : _google,
              ),
            ),
          ],
          const SizedBox(height: 12),
          Text(
            'By continuing you agree to our Terms and Privacy Policy.',
            textAlign: TextAlign.center,
            style: AppTextStyles.caption.copyWith(fontSize: 11.5),
          ),
        ],
      ),
      child: Form(
        key: _formKey,
        child: Obx(
          () => AppPhoneField(
            controller: _phone,
            dialCode: _dialCode,
            label: '',
            // National part only — the country code is the chip beside it,
            // so ten digits is the whole number.
            maxDigits: 10,
            enabled: !_otp.busy.value,
            errorText: _serverError,
            validator: Validators.phone,
            onDialCodeChanged: (code) => setState(() => _dialCode = code),
            onSubmitted: (_) => _submit(),
          ),
        ),
      ),
    );
  }
}
