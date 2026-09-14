import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/otp_controller.dart';
import '../../core/constants/auth_constants.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/auth_errors.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import '../../core/widgets/otp_code_field.dart';
import 'complete_profile_view.dart';
import 'onboarding_router.dart';
import 'phone_view.dart';
import 'widgets/auth_backdrop.dart';
import 'widgets/auth_header.dart';
import 'widgets/auth_sheet.dart';

/// Code entry. The server decides what happens next: an existing account gets
/// a session here, an unknown number continues to [CompleteProfileView].
class OtpView extends StatefulWidget {
  const OtpView({super.key});

  @override
  State<OtpView> createState() => _OtpViewState();
}

class _OtpViewState extends State<OtpView> {
  final _code = TextEditingController();
  final OtpController _otp = Get.find<OtpController>();

  String? _error;

  @override
  void initState() {
    super.initState();
    _code.addListener(_clearErrorOnEdit);
  }

  @override
  void dispose() {
    _code
      ..removeListener(_clearErrorOnEdit)
      ..dispose();
    super.dispose();
  }

  /// Drop the red boxes as soon as the user starts a fresh attempt.
  void _clearErrorOnEdit() {
    if (_error != null && _code.text.isNotEmpty) {
      setState(() => _error = null);
    }
  }

  /// The challenge is dead — expired, consumed, unknown or out of attempts.
  /// Resending will not help, so drop it and start over.
  Future<void> _restart(String message) async {
    await _otp.reset();
    if (!mounted) return;
    AppSnackbar.error(context, message);
    Get.offAll(() => const PhoneView());
  }

  Future<void> _submit([String? value]) async {
    final code = value ?? _code.text;
    if (code.length < AuthConstants.otpCodeLength) return;
    // The last digit auto-submits, so the Verify button can arrive second.
    if (_otp.busy.value) return;

    FocusScope.of(context).unfocus();
    setState(() => _error = null);

    try {
      final outcome = await _otp.verify(code);
      if (!mounted) return;
      if (outcome == OtpOutcome.signedIn) {
        // A returning account may have signed up before the onboarding
        // wizard existed, or been interrupted partway through it — resume
        // at whatever it's still missing rather than assuming it's done.
        final user = Get.find<AuthController>().user.value!;
        final destination = await OnboardingRouter.resume(user);
        if (!mounted) return;
        Get.offAll(() => destination);
      } else {
        // Replaces this screen, so backing out of the profile step lands on
        // the phone screen rather than a code that has already been spent.
        Get.off(() => const CompleteProfileView());
      }
    } on AuthFlowException catch (e) {
      if (!mounted) return;
      if (e.action == AuthErrorAction.restart) {
        await _restart(e.message);
        return;
      }
      // Wrong code: stay put and clear the boxes so the next attempt starts
      // from a clean slate.
      _code.clear();
      setState(() => _error = e.message);
    }
  }

  Future<void> _resend({String? channel}) async {
    setState(() => _error = null);
    try {
      await _otp.resend(channel: channel);
      if (!mounted) return;
      AppSnackbar.success(context, 'Code sent again.');
    } on AuthFlowException catch (e) {
      if (!mounted) return;
      if (e.action == AuthErrorAction.restart) {
        await _restart(e.message);
        return;
      }
      AppSnackbar.error(context, e.message);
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
          Obx(
            () => AuthHeader(
              title: 'Check your\nmessages',
              subtitle: _otp.phone,
              showBack: true,
            ),
          ),
          Align(
            alignment: Alignment.bottomCenter,
            child: AuthSheet(
              maxHeightFactor: 0.76,
              child: Obx(() {
                final challenge = _otp.challenge.value;
                return Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text('Enter the code', style: AppTextStyles.heading),
                    const SizedBox(height: 6),
                    Text(
                      // A bypass number (store reviewers, local development)
                      // gets no message at all — promising one would be a lie.
                      challenge == null || challenge.isBypass
                          ? 'Enter the verification code for this number.'
                          : 'We sent a ${AuthConstants.otpCodeLength}-digit code '
                              'to ${challenge.phone} by '
                              '${_channelLabel(challenge.channel)}.',
                      style: AppTextStyles.subheading,
                    ),
                    const SizedBox(height: 24),
                    // Left enabled while a verify is in flight so the
                    // keyboard and focus survive a wrong code — _submit
                    // guards against a double send.
                    OtpCodeField(
                      controller: _code,
                      hasError: _error != null,
                      onCompleted: _submit,
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Text(
                        _error!,
                        style: const TextStyle(
                          color: AppColors.error,
                          fontWeight: FontWeight.w600,
                          fontSize: 13,
                        ),
                      ),
                    ],
                    const SizedBox(height: 24),
                    GradientButton(
                      label: 'Verify',
                      loading: _otp.busy.value,
                      onPressed: _otp.busy.value ? null : () => _submit(),
                    ),
                    const SizedBox(height: 18),
                    _ResendRow(
                      secondsLeft: _otp.resendIn.value,
                      enabled: _otp.canResend,
                      label: _resendLabel(challenge?.channel),
                      onResend: () => _resend(channel: challenge?.channel),
                    ),
                    // Rendered from GET /api/auth/otp/channels, never
                    // hardcoded: WhatsApp is disabled server-side today and
                    // would return 400, and it lights up with no app release
                    // the moment it is provisioned.
                    for (final channel in _otp.fallbackChannels) ...[
                      const SizedBox(height: 10),
                      _ChannelButton(
                        label: channel.resendLabel,
                        enabled: _otp.canResend,
                        onTap: () => _resend(channel: channel.name),
                      ),
                    ],
                  ],
                );
              }),
            ),
          ),
        ],
      ),
    );
  }

  String _channelLabel(String? channel) =>
      _otp.channelNamed(channel)?.label ?? 'SMS';

  String _resendLabel(String? channel) {
    final match = _otp.channelNamed(channel);
    return match == null ? 'Resend code' : 'Resend ${match.label}';
  }
}

/// Countdown + resend. The cooldown shown here is the server's
/// `resendAvailableInSeconds`, not a client-side guess — an optimistic local
/// timer just produces `429`s.
class _ResendRow extends StatelessWidget {
  const _ResendRow({
    required this.secondsLeft,
    required this.enabled,
    required this.label,
    required this.onResend,
  });

  final int secondsLeft;
  final bool enabled;
  final String label;
  final VoidCallback onResend;

  @override
  Widget build(BuildContext context) {
    if (secondsLeft > 0) {
      return Text(
        'You can ask for the code again in ${secondsLeft}s',
        textAlign: TextAlign.center,
        style: AppTextStyles.subheading.copyWith(fontSize: 13),
      );
    }
    // Wrap, not Row: at a large system text size the two halves need to be
    // allowed onto separate lines instead of overflowing the card.
    return Wrap(
      alignment: WrapAlignment.center,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        const Text('Didn\'t get it? ', style: AppTextStyles.subheading),
        GestureDetector(
          onTap: enabled ? onResend : null,
          child: Text(label, style: AppTextStyles.link),
        ),
      ],
    );
  }
}

/// An alternative delivery channel offered by the backend. It re-delivers the
/// *same* code, which is why the copy never says "new code".
class _ChannelButton extends StatelessWidget {
  const _ChannelButton({
    required this.label,
    required this.enabled,
    required this.onTap,
  });

  final String label;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return OutlinedButton(
      onPressed: enabled ? onTap : null,
      style: OutlinedButton.styleFrom(
        padding: const EdgeInsets.symmetric(vertical: 14),
        side: const BorderSide(color: AppColors.divider),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      ),
      child: Text(
        label,
        style: const TextStyle(
          color: AppColors.textPrimary,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}
