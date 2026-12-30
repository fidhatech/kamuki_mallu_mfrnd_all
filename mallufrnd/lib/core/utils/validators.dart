import '../constants/auth_constants.dart';

/// Lightweight, reusable form validators for the auth screens.
class Validators {
  Validators._();

  static final RegExp _email = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');
  static final RegExp _nonDigits = RegExp(r'[^0-9]');

  static String? name(String? value) {
    if (value == null || value.trim().isEmpty) return 'Please enter your name';
    if (value.trim().length < 2) return 'That name looks a little short';
    return null;
  }

  /// The national part of a phone number, as typed next to a dial code. The
  /// server does the real normalisation — this only catches obvious typos
  /// before we spend one of the five hourly requests.
  static String? phone(String? value) {
    final digits = digitsOnly(value ?? '');
    if (digits.isEmpty) return 'Please enter your phone number';
    if (digits.length < 6) return 'That number looks too short';
    if (digits.length > 15) return 'That number looks too long';
    return null;
  }

  /// Email is optional profile data on this backend, never a credential, so
  /// an empty value is valid.
  static String? optionalEmail(String? value) {
    final v = value?.trim() ?? '';
    if (v.isEmpty) return null;
    if (!_email.hasMatch(v)) return 'Enter a valid email address';
    return null;
  }

  static String digitsOnly(String value) => value.replaceAll(_nonDigits, '');

  /// Combines a dial code and whatever the user typed into E.164. The backend
  /// strips spaces, dashes and parentheses itself and assumes
  /// [AuthConstants.defaultDialCode] for a bare national number, but sending
  /// an explicit country code removes the guesswork.
  static String toE164(String dialCode, String national) {
    final typed = national.trim();
    // Someone who pastes a full +91… number shouldn't get it doubled up.
    if (typed.startsWith('+')) return '+${digitsOnly(typed)}';
    return '$dialCode${digitsOnly(typed)}';
  }
}
