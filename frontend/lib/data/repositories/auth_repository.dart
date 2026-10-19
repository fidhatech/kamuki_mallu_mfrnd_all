import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/otp_models.dart';
import '../models/user_model.dart';

/// Every auth network call lives here. Controllers talk to this, never to
/// [ApiClient] directly.
///
/// There is no register/login pair: the app always starts at
/// `/otp/request`, and the *server* decides after verification whether the
/// number belongs to an account. `/api/auth/login` is admin-only and is
/// deliberately absent from this client.
class AuthRepository {
  AuthRepository(this._api);

  final ApiClient _api;

  /// Delivery channels that are actually configured server-side. Fetched once
  /// when the auth flow opens; render the fallback buttons from the result
  /// rather than hardcoding WhatsApp, which is currently disabled and would
  /// return `400`.
  Future<OtpChannels> channels() async {
    final json = await _api.get(ApiConstants.otpChannels);
    return OtpChannels.fromJson(json);
  }

  /// Starts a sign-in attempt. The response is identical for registered,
  /// unregistered and bypass numbers by design, so it says nothing about
  /// whether an account exists.
  Future<OtpChallenge> requestCode({
    required String phone,
    String? channel,
  }) async {
    final json = await _api.post(
      ApiConstants.otpRequest,
      body: {
        'phone': phone,
        if (channel != null) 'channel': channel,
      },
    );
    return OtpChallenge.fromJson(json, phone: phone);
  }

  /// Re-delivers the **same** code, optionally over another channel. It does
  /// not issue a new one, so a late SMS and a WhatsApp message always carry
  /// the same digits.
  Future<OtpChallenge> resendCode({
    required OtpChallenge challenge,
    String? channel,
  }) async {
    final json = await _api.post(
      ApiConstants.otpResend,
      body: {
        'challengeId': challenge.challengeId,
        if (channel != null) 'channel': channel,
      },
    );
    return OtpChallenge.fromJson(json, previous: challenge);
  }

  Future<OtpVerifyResult> verifyCode({
    required String challengeId,
    required String code,
  }) async {
    final json = await _api.post(
      ApiConstants.otpVerify,
      body: {'challengeId': challengeId, 'code': code},
    );
    return OtpVerifyResult.fromJson(json);
  }

  /// Exchanges a Firebase ID token from a Google sign-in for a session, or a
  /// signup token when the Google account is new — same shape as [verifyCode].
  Future<OtpVerifyResult> googleSignIn({required String idToken}) async {
    final json = await _api.post(
      ApiConstants.googleSignIn,
      body: {'idToken': idToken},
    );
    return OtpVerifyResult.fromJson(json);
  }

  /// The same for a Firebase ID token from Sign in with Apple.
  Future<OtpVerifyResult> appleSignIn({required String idToken}) async {
    final json = await _api.post(
      ApiConstants.appleSignIn,
      body: {'idToken': idToken},
    );
    return OtpVerifyResult.fromJson(json);
  }

  /// Finishes signing up a number that verified as new. [signupToken] proves
  /// control of the phone number; it is passed in the body, never as a bearer
  /// token.
  Future<AuthSession> completeSignup({
    required String signupToken,
    required String name,
    required String role,
    String? email,
  }) async {
    final json = await _api.post(
      ApiConstants.signupComplete,
      body: {
        'signupToken': signupToken,
        'name': name,
        'role': role,
        if (email != null && email.isNotEmpty) 'email': email,
      },
    );
    return AuthSession(
      token: (json['token'] ?? '').toString(),
      user: UserModel.fromJson(
        (json['user'] as Map<String, dynamic>?) ?? const {},
      ),
      welcomeBonus: (json['welcomeBonus'] as num?)?.toInt() ?? 0,
    );
  }

  /// The account behind the currently set bearer token. Used on cold start to
  /// find out whether a stored token is still good — a `401` means wipe it.
  Future<UserModel> me() async {
    final json = await _api.get(ApiConstants.me);
    final user = json['user'];
    return UserModel.fromJson(
      user is Map<String, dynamic> ? user : json,
    );
  }

  /// `PATCH /api/auth/me` — the account name, the account-level avatar and,
  /// for a plain `user`
  /// (a `service_provider` sets theirs on `PATCH /api/provider/me` instead),
  /// date of birth. Both feed `profileComplete` — see [UserModel].
  Future<UserModel> updateProfile({
    String? name,
    String? profilePhotoId,
    DateTime? dateOfBirth,
  }) async {
    final json = await _api.patch(
      ApiConstants.me,
      body: {
        if (name != null) 'name': name,
        if (profilePhotoId != null) 'profilePhotoId': profilePhotoId,
        if (dateOfBirth != null)
          'dateOfBirth': dateOfBirth.toUtc().toIso8601String(),
      },
    );
    final user = json['user'];
    return UserModel.fromJson(
      user is Map<String, dynamic> ? user : json,
    );
  }

  /// `DELETE /api/auth/me` — permanently deletes (anonymises) the signed-in
  /// account. Throws [ApiException] with a `409` while a withdrawal or a live
  /// call/chat is in progress; the message says which.
  Future<void> deleteAccount() async {
    await _api.delete(ApiConstants.me);
  }
}
