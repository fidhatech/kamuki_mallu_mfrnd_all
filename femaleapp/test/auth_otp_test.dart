// Unit tests for the pieces of the OTP flow that are easy to get subtly
// wrong: how the backend's status codes become user-facing copy and a
// recovery action, how a challenge survives process death, and how a typed
// number becomes E.164.

import 'package:flutter_test/flutter_test.dart';

import 'package:fidha_dating_app/core/network/api_exception.dart';
import 'package:fidha_dating_app/core/utils/auth_errors.dart';
import 'package:fidha_dating_app/core/utils/validators.dart';
import 'package:fidha_dating_app/data/models/otp_models.dart';
import 'package:fidha_dating_app/data/models/user_model.dart';

void main() {
  group('AuthErrors.request', () {
    test('a malformed number is an inline field error', () {
      final mapped = AuthErrors.request(
        const ApiException('phone must be a valid number', statusCode: 400),
      );
      expect(mapped.action, AuthErrorAction.inlinePhone);
    });

    test('an unavailable channel drops the channel rather than the number', () {
      final mapped = AuthErrors.request(
        const ApiException('channel whatsapp is disabled', statusCode: 400),
      );
      expect(mapped.action, AuthErrorAction.channelUnavailable);
    });

    test('the hourly cap does not ask the user to retry immediately', () {
      final mapped = AuthErrors.request(
        const ApiException('rate limited', statusCode: 429),
      );
      expect(mapped.action, AuthErrorAction.stay);
      expect(mapped.message, contains('hour'));
    });

    test('a provider rejection is reported as a real failure', () {
      final mapped = AuthErrors.request(
        const ApiException('msg91 rejected', statusCode: 502),
      );
      expect(mapped.message, contains('nothing was delivered'));
    });
  });

  group('AuthErrors.verify', () {
    test('a wrong code keeps the user on the code screen', () {
      final mapped = AuthErrors.verify(
        const ApiException('invalid code', statusCode: 401),
      );
      expect(mapped.action, AuthErrorAction.stay);
    });

    test('the remaining attempt count is re-worded, not echoed', () {
      final mapped = AuthErrors.verify(
        const ApiException(
          'Invalid code. 2 attempts remaining.',
          statusCode: 401,
        ),
      );
      expect(mapped.action, AuthErrorAction.stay);
      expect(mapped.message, contains('2 tries left'));
      expect(mapped.message, isNot(contains('Invalid code.')));
    });

    test('exhausted attempts kill the challenge', () {
      final mapped = AuthErrors.verify(
        const ApiException('0 attempts remaining', statusCode: 401),
      );
      expect(mapped.action, AuthErrorAction.restart);
    });

    test('an expired or already-used challenge restarts the flow', () {
      // Also the shape a retry after a timed-out verify takes.
      final mapped = AuthErrors.verify(
        const ApiException('challenge has already been used', statusCode: 400),
      );
      expect(mapped.action, AuthErrorAction.restart);
    });

    test('an unknown challenge id restarts the flow', () {
      final mapped = AuthErrors.verify(
        const ApiException('not found', statusCode: 404),
      );
      expect(mapped.action, AuthErrorAction.restart);
    });

    test('a lost connection is not confused with a bad code', () {
      final mapped = AuthErrors.verify(const ApiException('timeout'));
      expect(mapped.action, AuthErrorAction.stay);
      expect(mapped.message, contains('connection'));
    });
  });

  test('a number registered mid-signup restarts the flow', () {
    final mapped = AuthErrors.signup(
      const ApiException('phone already registered', statusCode: 409),
    );
    expect(mapped.action, AuthErrorAction.restart);
  });

  group('OtpChallenge', () {
    test('turns the server cooldown into an absolute instant', () {
      final challenge = OtpChallenge.fromJson(const {
        'phone': '+917869088589',
        'challengeId': 'abc',
        'channel': 'sms',
        'expiresInSeconds': 300,
        'resendAvailableInSeconds': 60,
      });

      expect(challenge.secondsUntilResend, inInclusiveRange(58, 60));
      expect(challenge.isExpired, isFalse);
      expect(challenge.isBypass, isFalse);
    });

    test('a bypass number reports that nothing was sent', () {
      final challenge = OtpChallenge.fromJson(const {
        'phone': '+917869088589',
        'challengeId': 'abc',
        'channel': null,
        'expiresInSeconds': 300,
        'resendAvailableInSeconds': 60,
      });

      expect(challenge.isBypass, isTrue);
    });

    test('a resend keeps the challenge it re-delivers', () {
      final original = OtpChallenge.fromJson(const {
        'phone': '+917869088589',
        'challengeId': 'abc',
        'channel': 'sms',
        'expiresInSeconds': 300,
        'resendAvailableInSeconds': 60,
      });

      // The same code goes out again, so the id, number and expiry must not
      // move even if the response omits them.
      final resent = OtpChallenge.fromJson(
        const {'resendAvailableInSeconds': 60, 'channel': 'whatsapp'},
        previous: original,
      );

      expect(resent.challengeId, 'abc');
      expect(resent.phone, '+917869088589');
      expect(resent.expiresAt, original.expiresAt);
      expect(resent.channel, 'whatsapp');
    });

    test('survives a round trip through storage', () {
      final challenge = OtpChallenge.fromJson(const {
        'phone': '+917869088589',
        'challengeId': 'abc',
        'channel': 'sms',
        'expiresInSeconds': 300,
        'resendAvailableInSeconds': 60,
      });

      final restored = OtpChallenge.fromStored(challenge.toJson());

      expect(restored.challengeId, challenge.challengeId);
      expect(restored.phone, challenge.phone);
      // Storage round-trips at millisecond resolution, which is all the
      // countdown and the expiry check ever look at.
      expect(
        restored.expiresAt.millisecondsSinceEpoch,
        challenge.expiresAt.millisecondsSinceEpoch,
      );
      expect(
        restored.resendAvailableAt.millisecondsSinceEpoch,
        challenge.resendAvailableAt.millisecondsSinceEpoch,
      );
      expect(restored.channel, 'sms');
    });
  });

  group('OtpVerifyResult', () {
    test('an existing account comes back as a session', () {
      final result = OtpVerifyResult.fromJson(const {
        'isNewUser': false,
        'token': 'jwt',
        'user': {'id': '1', 'phone': '+91786', 'name': 'Asha', 'role': 'user'},
      });

      expect(result.isNewUser, isFalse);
      expect(result.session?.token, 'jwt');
      expect(result.session?.user.name, 'Asha');
      expect(result.signupToken, isNull);
    });

    test('a new number comes back as a signup token, not a session', () {
      final result = OtpVerifyResult.fromJson(const {
        'isNewUser': true,
        'signupToken': 'short-lived',
        'phone': '+917869088589',
      });

      expect(result.isNewUser, isTrue);
      expect(result.session, isNull);
      expect(result.signupToken, 'short-lived');
    });
  });

  group('UserModel', () {
    test('treats a missing email as absent and shows the phone instead', () {
      final user = UserModel.fromJson(const {
        'id': '1',
        'phone': '+917869088589',
        'name': 'Asha Rao',
        'role': 'user',
        'email': null,
      });

      expect(user.email, isNull);
      expect(user.handle, '+917869088589');
      expect(user.initials, 'AR');
    });
  });

  group('Validators.toE164', () {
    test('prefixes the selected dial code', () {
      expect(Validators.toE164('+91', '78690 88589'), '+917869088589');
    });

    test('does not double up a pasted international number', () {
      expect(Validators.toE164('+91', '+47 123 45 678'), '+4712345678');
    });
  });
}
