import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/app_colors.dart';
import '../theme/app_text_styles.dart';

/// A country dial code offered by [AppPhoneField].
class DialCode {
  const DialCode({required this.code, required this.flag, required this.name});

  final String code;
  final String flag;
  final String name;

  static const india = DialCode(code: '+91', flag: '🇮🇳', name: 'India');

  /// Kept deliberately short. The backend accepts any E.164 number and assumes
  /// +91 for a bare national one, so this is convenience, not validation.
  static const all = <DialCode>[
    india,
    DialCode(code: '+47', flag: '🇳🇴', name: 'Norway'),
    DialCode(code: '+1', flag: '🇺🇸', name: 'United States'),
    DialCode(code: '+44', flag: '🇬🇧', name: 'United Kingdom'),
    DialCode(code: '+971', flag: '🇦🇪', name: 'United Arab Emirates'),
    DialCode(code: '+65', flag: '🇸🇬', name: 'Singapore'),
    DialCode(code: '+61', flag: '🇦🇺', name: 'Australia'),
  ];
}

/// Phone entry with a leading dial-code chip. The number is the only
/// credential in this app, so it gets its own field rather than a generic text
/// input — and the whole row lights up on focus, which is the one moment the
/// user needs to be told where they are typing.
class AppPhoneField extends StatefulWidget {
  const AppPhoneField({
    super.key,
    required this.controller,
    required this.dialCode,
    required this.onDialCodeChanged,
    this.label = 'Phone number',
    this.enabled = true,
    this.errorText,
    this.validator,
    this.onSubmitted,
    this.maxDigits = 10,
  });

  final TextEditingController controller;
  final DialCode dialCode;
  final ValueChanged<DialCode> onDialCodeChanged;

  /// How many digits the national part may hold. The country code lives in the
  /// chip beside the field, so this is the national number alone — 10 covers
  /// every dial code offered here.
  final int maxDigits;

  /// Shown above the field. Pass an empty string to drop it when the
  /// surrounding copy already says what to type.
  final String label;
  final bool enabled;

  /// Server-side complaint about the number (a `400` from `/otp/request`),
  /// shown under the field alongside local validation.
  final String? errorText;
  final String? Function(String?)? validator;
  final ValueChanged<String>? onSubmitted;

  @override
  State<AppPhoneField> createState() => _AppPhoneFieldState();
}

class _AppPhoneFieldState extends State<AppPhoneField> {
  final _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    _focus.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  Future<void> _pickDialCode() async {
    FocusScope.of(context).unfocus();
    final picked = await showModalBottomSheet<DialCode>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _DialCodeSheet(selected: widget.dialCode),
    );
    if (picked != null) widget.onDialCodeChanged(picked);
  }

  @override
  Widget build(BuildContext context) {
    // The whole row is the form field, so the validation message lands under
    // the bordered container instead of being squeezed inside it.
    return FormField<String>(
      initialValue: widget.controller.text,
      validator: (_) => widget.validator?.call(widget.controller.text),
      builder: (state) {
        final error = widget.errorText ?? state.errorText;
        final focused = _focus.hasFocus;
        final borderColor = error != null
            ? AppColors.error
            : focused
                ? AppColors.primary
                : AppColors.fieldBorder;

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (widget.label.isNotEmpty) ...[
              Text(widget.label, style: AppTextStyles.label),
              const SizedBox(height: 10),
            ],
            AnimatedContainer(
              duration: const Duration(milliseconds: 180),
              curve: Curves.easeOut,
              decoration: BoxDecoration(
                color: focused ? AppColors.surface : AppColors.field,
                borderRadius: BorderRadius.circular(20),
                border:
                    Border.all(color: borderColor, width: focused ? 1.6 : 1.2),
                boxShadow: focused && error == null
                    ? [
                        BoxShadow(
                          color: AppColors.primary.withOpacity(0.16),
                          blurRadius: 18,
                          spreadRadius: -2,
                          offset: const Offset(0, 6),
                        ),
                      ]
                    : null,
              ),
              child: Row(
                children: [
                  _DialCodeChip(
                    dialCode: widget.dialCode,
                    onTap: widget.enabled ? _pickDialCode : null,
                  ),
                  Container(width: 1, height: 26, color: AppColors.divider),
                  Expanded(
                    child: TextField(
                      controller: widget.controller,
                      focusNode: _focus,
                      enabled: widget.enabled,
                      keyboardType: TextInputType.phone,
                      textInputAction: TextInputAction.done,
                      autofillHints: const [
                        AutofillHints.telephoneNumberNational,
                      ],
                      inputFormatters: [
                        FilteringTextInputFormatter.allow(
                            RegExp(r'[0-9 ()+-]')),
                        _DigitLimitingFormatter(widget.maxDigits),
                      ],
                      onChanged: (value) {
                        state.didChange(value);
                        // Drop a stale "enter a valid number" the moment the
                        // user fixes it, rather than on the next submit.
                        if (state.hasError) state.validate();
                      },
                      onSubmitted: widget.onSubmitted,
                      style: AppTextStyles.body.copyWith(
                        fontSize: 17,
                        fontWeight: FontWeight.w600,
                        letterSpacing: 0.6,
                      ),
                      cursorColor: AppColors.primary,
                      decoration: InputDecoration(
                        hintText: '00000 00000',
                        hintStyle: AppTextStyles.body.copyWith(
                          fontSize: 17,
                          letterSpacing: 0.6,
                          color: AppColors.textSecondary.withOpacity(0.7),
                          fontWeight: FontWeight.w400,
                        ),
                        isDense: true,
                        border: InputBorder.none,
                        enabledBorder: InputBorder.none,
                        focusedBorder: InputBorder.none,
                        disabledBorder: InputBorder.none,
                        contentPadding:
                            const EdgeInsets.fromLTRB(14, 19, 16, 19),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            if (error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8, left: 4),
                child: Row(
                  children: [
                    const Icon(Icons.error_outline_rounded,
                        size: 15, color: AppColors.error),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        error,
                        style: const TextStyle(
                          color: AppColors.error,
                          fontWeight: FontWeight.w600,
                          fontSize: 12.5,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        );
      },
    );
  }
}

/// Caps the field at a number of **digits**, not characters.
///
/// A plain [LengthLimitingTextInputFormatter] counts everything, and this field
/// deliberately allows spaces and brackets so a long number stays readable — so
/// a 10-character limit would cut `98765 43210` a digit short. Anything typed
/// or pasted beyond the allowance is dropped and the separators are kept.
class _DigitLimitingFormatter extends TextInputFormatter {
  const _DigitLimitingFormatter(this.maxDigits);

  final int maxDigits;

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final kept = StringBuffer();
    var digits = 0;

    for (final rune in newValue.text.runes) {
      final isDigit = rune >= 0x30 && rune <= 0x39;
      if (isDigit) {
        if (digits == maxDigits) continue;
        digits++;
      }
      kept.writeCharCode(rune);
    }

    final text = kept.toString();
    if (text == newValue.text) return newValue;

    // Only reached when something was dropped, so the caret goes to the end
    // rather than being left pointing at an offset that no longer exists.
    return TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
  }
}

/// The tappable country chip inside the field.
class _DialCodeChip extends StatelessWidget {
  const _DialCodeChip({required this.dialCode, required this.onTap});

  final DialCode dialCode;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: const BorderRadius.horizontal(left: Radius.circular(19)),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 18, 12, 18),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(dialCode.flag, style: const TextStyle(fontSize: 20)),
            const SizedBox(width: 8),
            Text(
              dialCode.code,
              style: AppTextStyles.body.copyWith(
                fontSize: 16,
                fontWeight: FontWeight.w700,
              ),
            ),
            const Icon(
              Icons.expand_more_rounded,
              size: 18,
              color: AppColors.textSecondary,
            ),
          ],
        ),
      ),
    );
  }
}

class _DialCodeSheet extends StatelessWidget {
  const _DialCodeSheet({required this.selected});

  final DialCode selected;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.all(12),
      padding: const EdgeInsets.fromLTRB(10, 12, 10, 16),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(30),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            height: 4,
            width: 42,
            decoration: BoxDecoration(
              color: AppColors.divider,
              borderRadius: BorderRadius.circular(4),
            ),
          ),
          const SizedBox(height: 18),
          const Text('Choose your country', style: AppTextStyles.heading),
          const SizedBox(height: 14),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              padding: const EdgeInsets.symmetric(horizontal: 4),
              children: [
                for (final code in DialCode.all)
                  _DialCodeTile(
                    code: code,
                    selected: code.code == selected.code,
                    onTap: () => Navigator.of(context).pop(code),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _DialCodeTile extends StatelessWidget {
  const _DialCodeTile({
    required this.code,
    required this.selected,
    required this.onTap,
  });

  final DialCode code;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Material(
        color: selected ? AppColors.primary.withOpacity(0.08) : AppColors.field,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
            child: Row(
              children: [
                Text(code.flag, style: const TextStyle(fontSize: 22)),
                const SizedBox(width: 14),
                Expanded(
                  child: Text(
                    code.name,
                    style: AppTextStyles.body.copyWith(
                      fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                    ),
                  ),
                ),
                Text(
                  code.code,
                  style: selected
                      ? AppTextStyles.link
                      : AppTextStyles.subheading.copyWith(
                          fontWeight: FontWeight.w600,
                        ),
                ),
                if (selected) ...[
                  const SizedBox(width: 8),
                  const Icon(Icons.check_circle_rounded,
                      size: 18, color: AppColors.primary),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
