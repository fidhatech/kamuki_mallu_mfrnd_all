import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../constants/auth_constants.dart';
import '../theme/app_colors.dart';
import '../motion/blur_fade.dart';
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

class _OtpCodeFieldState extends State<OtpCodeField> with SingleTickerProviderStateMixin {
  final FocusNode _focus = FocusNode();

  /// A wrong code shakes the row, a beat of "no" you can see without reading.
  late final AnimationController _shake = AnimationController(vsync: this, duration: const Duration(milliseconds: 420));

  @override
  void didUpdateWidget(covariant OtpCodeField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.hasError && !oldWidget.hasError && !MediaQuery.of(context).disableAnimations) {
      _shake.forward(from: 0);
      HapticFeedback.mediumImpact();
    }
  }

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
    _shake.dispose();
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
          AnimatedBuilder(
            animation: _shake,
            builder: (context, child) => Transform.translate(
              // Three decaying swings.
              offset: Offset(math.sin(_shake.value * math.pi * 6) * 10 * (1 - _shake.value), 0),
              child: child,
            ),
            child: Row(
              children: [
                for (var i = 0; i < widget.length; i++) ...[
                  if (i > 0) const SizedBox(width: 8),
                  Expanded(
                    // The boxes arrive one after another, left to right.
                    child: BlurFade(
                      delay: Duration(milliseconds: 160 + i * 45),
                      offset: 12,
                      child: _DigitBox(
                        digit: i < digits.length ? digits[i] : '',
                        active: _focus.hasFocus && i == digits.length,
                        hasError: widget.hasError,
                      ),
                    ),
                  ),
                ],
              ],
            ),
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
    final filled = digit.isNotEmpty;
    final borderColor = hasError
        ? AppColors.error
        : active
            ? AppColors.rose
            : filled
                ? AppColors.textPrimary.withValues(alpha: 0.18)
                : AppColors.fieldBorder;

    return AnimatedContainer(
      duration: const Duration(milliseconds: 180),
      curve: Curves.easeOut,
      height: 58,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: filled || active ? AppColors.surface : AppColors.field,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: borderColor, width: active ? 1.6 : 1),
        boxShadow: active
            ? [BoxShadow(color: AppColors.brand.withValues(alpha: 0.18), blurRadius: 14, spreadRadius: -2)]
            : const [],
      ),
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 220),
        switchInCurve: Curves.easeOutBack,
        transitionBuilder: (child, anim) => ScaleTransition(scale: anim, child: FadeTransition(opacity: anim, child: child)),
        child: filled
            ? Text(
                digit,
                key: ValueKey(digit),
                style: AppTextStyles.figure.copyWith(fontSize: 24, fontWeight: FontWeight.w600),
              )
            : active
                ? const _Caret(key: ValueKey('caret'))
                : const SizedBox.shrink(key: ValueKey('empty')),
      ),
    );
  }
}

/// A slim blinking caret in the box that's waiting for the next digit.
class _Caret extends StatefulWidget {
  const _Caret({super.key});

  @override
  State<_Caret> createState() => _CaretState();
}

class _CaretState extends State<_Caret> with SingleTickerProviderStateMixin {
  late final AnimationController _blink = AnimationController(vsync: this, duration: const Duration(milliseconds: 1000))
    ..repeat(reverse: true);

  @override
  void dispose() {
    _blink.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FadeTransition(
      opacity: _blink,
      child: Container(width: 2, height: 24, decoration: BoxDecoration(color: AppColors.rose, borderRadius: BorderRadius.circular(2))),
    );
  }
}
