import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../constants/auth_constants.dart';
import '../theme/app_colors.dart';
import '../theme/app_text_styles.dart';

/// Segmented one-time-code entry.
///
/// The box count comes from [length] rather than being baked into the layout —
/// six digits is the backend's default (`OTP_LENGTH`), not a contract, and a
/// server-side move to five or eight must not require an app release.
///
/// Underneath the boxes sits one real, fully transparent [TextField]. That is
/// what makes the two things the guide insists on work: iOS offers the code
/// from the notification via [AutofillHints.oneTimeCode], and long-press paste
/// keeps working for everyone the autofill path strands — dual SIM, message
/// filtering, custom SMS apps.
class OtpCodeField extends StatefulWidget {
  const OtpCodeField({
    super.key,
    required this.controller,
    required this.onCompleted,
    this.length = AuthConstants.otpCodeLength,
    this.enabled = true,
    this.hasError = false,
    this.autofocus = true,
  });

  final TextEditingController controller;

  /// Fired once the last digit lands — by typing, pasting or autofill.
  final ValueChanged<String> onCompleted;
  final int length;
  final bool enabled;
  final bool hasError;
  final bool autofocus;

  @override
  State<OtpCodeField> createState() => _OtpCodeFieldState();
}

class _OtpCodeFieldState extends State<OtpCodeField> {
  final FocusNode _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_onChanged);
    _focus.addListener(_repaint);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_onChanged);
    _focus
      ..removeListener(_repaint)
      ..dispose();
    super.dispose();
  }

  void _repaint() {
    if (mounted) setState(() {});
  }

  void _onChanged() {
    _repaint();
    final value = widget.controller.text;
    if (value.length == widget.length) {
      _focus.unfocus();
      widget.onCompleted(value);
    }
  }

  @override
  Widget build(BuildContext context) {
    final digits = widget.controller.text;

    return GestureDetector(
      onTap: widget.enabled ? () => _focus.requestFocus() : null,
      behavior: HitTestBehavior.translucent,
      child: Stack(
        children: [
          Row(
            children: [
              for (var i = 0; i < widget.length; i++) ...[
                if (i > 0) const SizedBox(width: 10),
                Expanded(
                  child: _DigitBox(
                    digit: i < digits.length ? digits[i] : '',
                    active: _focus.hasFocus && i == digits.length,
                    hasError: widget.hasError,
                  ),
                ),
              ],
            ],
          ),
          // The real input: invisible, but on top so taps, the keyboard, the
          // paste toolbar and autofill all address it directly. Opacity does
          // not affect hit testing, and the selection toolbar lives in an
          // overlay so it stays visible.
          Positioned.fill(
            child: Opacity(
              opacity: 0,
              child: TextField(
                controller: widget.controller,
                focusNode: _focus,
                enabled: widget.enabled,
                autofocus: widget.autofocus,
                keyboardType: TextInputType.number,
                textInputAction: TextInputAction.done,
                autofillHints: const [AutofillHints.oneTimeCode],
                inputFormatters: [
                  FilteringTextInputFormatter.digitsOnly,
                  LengthLimitingTextInputFormatter(widget.length),
                ],
                decoration: const InputDecoration.collapsed(hintText: ''),
                style: const TextStyle(fontSize: 24),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _DigitBox extends StatelessWidget {
  const _DigitBox({
    required this.digit,
    required this.active,
    required this.hasError,
  });

  final String digit;
  final bool active;
  final bool hasError;

  @override
  Widget build(BuildContext context) {
    final borderColor = hasError
        ? AppColors.error
        : active
            ? AppColors.primary
            : AppColors.field;

    return AnimatedContainer(
      duration: const Duration(milliseconds: 140),
      height: 60,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: borderColor, width: active ? 1.8 : 1.2),
      ),
      child: Text(
        digit,
        style: AppTextStyles.heading.copyWith(fontSize: 24),
      ),
    );
  }
}
