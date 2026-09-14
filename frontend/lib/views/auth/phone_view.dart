import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/otp_controller.dart';
import '../../core/constants/app_branding.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/auth_errors.dart';
import '../../core/utils/validators.dart';
import '../../core/widgets/app_phone_field.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import 'otp_view.dart';
import 'widgets/auth_backdrop.dart';
import 'widgets/auth_header.dart';
import 'widgets/auth_sheet.dart';

/// The single entry point into the app.
///
/// There is deliberately no "Log in" / "Sign up" split: the request step
/// answers identically for registered, unregistered and bypass numbers, so
/// whether an account exists is only known after the code is verified — and
/// that is what stops anyone enumerating the user base from an
/// unauthenticated endpoint.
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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.violet,
      // The sheet lifts itself over the keyboard, so the Scaffold must not
      // also resize and squeeze the brand header out of the way.
      resizeToAvoidBottomInset: false,
      body: Stack(
        children: [
          const Positioned.fill(child: AuthBackdrop()),
          const AuthHeader(
            title: 'Welcome to\n${AppBranding.appName}',
            subtitle: 'Meet, chat and call real people near you.',
            showBadge: true,
          ),
          Align(
            alignment: Alignment.bottomCenter,
            child: AuthSheet(
              // The primary action is pinned so it stays reachable with the
              // keyboard up on a short screen.
              footer: Obx(
                () => GradientButton(
                  label: 'Continue',
                  trailingIcon: Icons.arrow_forward_rounded,
                  loading: _otp.busy.value,
                  onPressed: _otp.busy.value ? null : _submit,
                ),
              ),
              child: Form(
                key: _formKey,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Enter your number',
                      style: AppTextStyles.heading,
                    ),
                    const SizedBox(height: 6),
                    const Text(
                      'One tap and you\'re in — no password to create, '
                      'nothing to remember.',
                      style: AppTextStyles.subheading,
                    ),
                    const SizedBox(height: 22),
                    Obx(
                      () => AppPhoneField(
                        controller: _phone,
                        dialCode: _dialCode,
                        label: '',
                        // National part only — the country code is the chip
                        // beside it, so ten digits is the whole number.
                        maxDigits: 10,
                        enabled: !_otp.busy.value,
                        errorText: _serverError,
                        validator: Validators.phone,
                        onDialCodeChanged: (code) =>
                            setState(() => _dialCode = code),
                        onSubmitted: (_) => _submit(),
                      ),
                    ),
                    const SizedBox(height: 24),
                    const _PromiseRow(),
                    const SizedBox(height: 18),
                    const _FinePrint(),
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

/// The three reasons to hand over a phone number, as small chips under the
/// button. Each one answers a real hesitation — is my number safe, will I get
/// spam, is this another sign-up form.
class _PromiseRow extends StatelessWidget {
  const _PromiseRow();

  static const _promises = <(IconData, String)>[
    (Icons.lock_rounded, 'Number stays\nprivate'),
    (Icons.bolt_rounded, 'Sign in\nin seconds'),
    (Icons.verified_user_rounded, 'Real, verified\nmembers'),
  ];

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        for (final (icon, text) in _promises)
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: Column(
                children: [
                  Container(
                    height: 38,
                    width: 38,
                    decoration: BoxDecoration(
                      color: AppColors.primary.withOpacity(0.09),
                      shape: BoxShape.circle,
                    ),
                    child: Icon(icon, size: 18, color: AppColors.primary),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    text,
                    textAlign: TextAlign.center,
                    style: AppTextStyles.caption.copyWith(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: AppColors.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

/// Sign-up expectation plus the terms line. Not tappable: this build has no
/// terms screen to open, and a link that goes nowhere is worse than plain text.
class _FinePrint extends StatelessWidget {
  const _FinePrint();

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        const Divider(color: AppColors.divider, height: 1),
        const SizedBox(height: 14),
        const Text.rich(
          TextSpan(
            style: AppTextStyles.caption,
            children: [
              TextSpan(
                text: 'New to ${AppBranding.appName}? ',
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  color: AppColors.textPrimary,
                ),
              ),
              TextSpan(text: 'Your profile is set up right after you verify.'),
            ],
          ),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 8),
        Text(
          'By continuing you agree to our Terms and Privacy Policy.',
          textAlign: TextAlign.center,
          style: AppTextStyles.caption.copyWith(
            fontSize: 11.5,
            color: AppColors.textSecondary.withOpacity(0.85),
          ),
        ),
      ],
    );
  }
}
