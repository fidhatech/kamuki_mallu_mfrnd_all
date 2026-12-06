import '../network/api_exception.dart';

/// What the UI should do after a failed step of the OTP flow.
enum AuthErrorAction {
  /// Show the message and leave the user where they are.
  stay,

  /// The phone number itself is the problem — render it under the field.
  inlinePhone,

  /// The challenge is dead (expired, consumed, unknown, or out of attempts).
  /// Clear the stored challenge and send the user back to the phone screen;
  /// resending will not help.
  restart,

  /// The requested delivery channel isn't configured. Drop it from the
  /// fallback buttons and stay on SMS.
  channelUnavailable,
}

/// A failure from the OTP flow with copy that is safe to show a user.
///
/// The backend's `error.message` is written for developers, so every status
/// code is mapped to our own wording here rather than surfaced raw.
class AuthFlowException implements Exception {
  const AuthFlowException(this.message, {this.action = AuthErrorAction.stay});

  final String message;
  final AuthErrorAction action;

  @override
  String toString() => 'AuthFlowException($action): $message';
}

/// Maps [ApiException]s from each auth endpoint onto user-facing copy.
class AuthErrors {
  AuthErrors._();

  static const _network = 'No connection. Check your network and try again.';
  static const _unknown = 'Something went wrong. Please try again.';

  /// `POST /api/auth/otp/request`
  static AuthFlowException request(ApiException e) {
    if (e.isNetwork) return const AuthFlowException(_network);
    switch (e.statusCode) {
      case 400:
        if (_isChannelProblem(e.message)) {
          return const AuthFlowException(
            'That option isn\'t available right now. We\'ve sent your code by SMS.',
            action: AuthErrorAction.channelUnavailable,
          );
        }
        return const AuthFlowException(
          'That doesn\'t look like a valid phone number.',
          action: AuthErrorAction.inlinePhone,
        );
      case 429:
        return const AuthFlowException(
          'Too many attempts for this number. Try again in an hour.',
        );
      case 502:
        return const AuthFlowException(
          'We couldn\'t send your code — nothing was delivered. Please try again.',
        );
      default:
        return const AuthFlowException(_unknown);
    }
  }

  /// `POST /api/auth/otp/verify`
  static AuthFlowException verify(ApiException e) {
    if (e.isNetwork) return const AuthFlowException(_network);
    switch (e.statusCode) {
      case 400:
        // Also the shape a retry after a timed-out verify takes: the code may
        // already have been consumed. Start over rather than treat it as a bug.
        return const AuthFlowException(
          'That code expired — request a new one.',
          action: AuthErrorAction.restart,
        );
      case 401:
        final remaining = _remainingAttempts(e.message);
        if (remaining == 0 || _isExhausted(e.message)) {
          return const AuthFlowException(
            'Too many incorrect codes. Request a new one to continue.',
            action: AuthErrorAction.restart,
          );
        }
        if (remaining != null) {
          final tries = remaining == 1 ? 'try' : 'tries';
          return AuthFlowException(
            'That code isn\'t right — $remaining $tries left.',
          );
        }
        return const AuthFlowException('That code isn\'t right. Try again.');
      case 404:
        return const AuthFlowException(
          'That sign-in attempt is no longer valid. Let\'s start again.',
          action: AuthErrorAction.restart,
        );
      default:
        return const AuthFlowException(_unknown);
    }
  }

  /// `POST /api/auth/otp/resend`
  static AuthFlowException resend(ApiException e) {
    if (e.isNetwork) return const AuthFlowException(_network);
    switch (e.statusCode) {
      case 400:
        if (_isChannelProblem(e.message)) {
          return const AuthFlowException(
            'That option isn\'t available right now.',
            action: AuthErrorAction.channelUnavailable,
          );
        }
        return const AuthFlowException(
          'That code expired — request a new one.',
          action: AuthErrorAction.restart,
        );
      case 404:
        return const AuthFlowException(
          'That sign-in attempt is no longer valid. Let\'s start again.',
          action: AuthErrorAction.restart,
        );
      case 429:
        // Unreachable while the countdown is driven by the server's
        // `resendAvailableInSeconds`, but the button is not the only way here.
        return const AuthFlowException('Hang on a moment before trying again.');
      case 502:
        return const AuthFlowException(
          'We couldn\'t resend your code. Please try again.',
        );
      default:
        return const AuthFlowException(_unknown);
    }
  }

  /// `POST /api/auth/google` and `/api/auth/apple`. [provider] is the name
  /// shown to the user: `Google` or `Apple`.
  static AuthFlowException social(ApiException e, String provider) {
    if (e.isNetwork) return const AuthFlowException(_network);
    switch (e.statusCode) {
      case 503:
        return AuthFlowException(
          '$provider sign-in isn\'t available right now. Please use your phone number.',
        );
      default:
        return AuthFlowException(
          '$provider sign-in didn\'t work. Please try again.',
        );
    }
  }

  /// `POST /api/auth/signup/complete`. [provider] (`Google` / `Apple`) when
  /// the signup started from that sign-in rather than a phone number, for the
  /// wording.
  static AuthFlowException signup(ApiException e, {String? provider}) {
    if (e.isNetwork) return const AuthFlowException(_network);
    switch (e.statusCode) {
      case 401:
        // The signup token is only good for 15 minutes.
        return AuthFlowException(
          provider != null
              ? 'That took a little too long. Let\'s sign in with $provider again.'
              : 'That took a little too long. Let\'s verify your number again.',
          action: AuthErrorAction.restart,
        );
      case 409 when e.message.contains('sign up as female'):
        // This number (or Google / Apple account) already has a male account,
        // in this app or another, and one identity is never both a male and a
        // female account. The server's sentence says exactly that.
        return AuthFlowException(e.message);
      case 409:
        return AuthFlowException(
          provider != null
              ? 'That $provider account is already registered. Sign in again and you\'ll go straight in.'
              : 'That number is already registered. Sign in again and you\'ll go straight in.',
          action: AuthErrorAction.restart,
        );
      default:
        return const AuthFlowException(_unknown);
    }
  }

  /// The onboarding wizard's own profile steps — `PATCH /api/auth/me` (date
  /// of birth, photo). Unlike the other mappers, a `400` here is shown
  /// verbatim: the backend's own message ("must be at least 18 years old")
  /// is already the right sentence for a user to read.
  static AuthFlowException profile(ApiException e) {
    if (e.isNetwork) return const AuthFlowException(_network);
    if (e.statusCode == 400 && e.message.isNotEmpty) {
      return AuthFlowException(e.message);
    }
    return const AuthFlowException(_unknown);
  }

  static bool _isChannelProblem(String message) {
    final m = message.toLowerCase();
    return m.contains('channel') || m.contains('whatsapp');
  }

  static bool _isExhausted(String message) {
    final m = message.toLowerCase();
    return m.contains('exhaust') || m.contains('no attempts');
  }

  /// The backend tells the user how many tries remain; we re-word it rather
  /// than print the developer-facing sentence.
  static int? _remainingAttempts(String message) {
    final ahead = RegExp(r'(\d+)\s*(?:more\s+)?attempts?', caseSensitive: false)
        .firstMatch(message);
    if (ahead != null) return int.tryParse(ahead.group(1)!);
    final behind = RegExp(r'attempts?\D{0,16}?(\d+)', caseSensitive: false)
        .firstMatch(message);
    if (behind != null) return int.tryParse(behind.group(1)!);
    return null;
  }
}
