/// Knobs for the OTP sign-in flow that are *not* served by the backend.
///
/// The code length in particular is a default (`OTP_LENGTH` server-side), not
/// a contract — it lives here so a server-side move to five or eight digits is
/// a one-line change rather than a redesign of the code screen.
class AuthConstants {
  AuthConstants._();

  /// How many digits the code entry renders.
  static const int otpCodeLength = 6;

  /// Fallback used before `GET /api/auth/otp/channels` answers, and whenever
  /// that call fails. SMS is always configured.
  static const String defaultChannel = 'sms';

  /// Roles a phone account may self-register as. `admin` is rejected by the
  /// backend — there is no way to self-register as one.
  static const String roleUser = 'user';
  static const String roleServiceProvider = 'service_provider';

  /// Genders the signup screen offers. They are the values
  /// `PATCH /api/provider/me` stores on a creator profile, and discovery
  /// returns the same strings.
  static const String genderFemale = 'female';
  static const String genderMale = 'male';

  /// **This is the host app (M FRND HOST).** Every account it creates is a
  /// host (`service_provider`), and the signup screen never asks for gender.
  /// Members (`user`) sign up on the separate MalluFriend app, so nothing here
  /// creates one.
  static String roleForGender(String gender) => roleServiceProvider;

  /// Dial code assumed when the user types a bare national number. The
  /// backend makes the same assumption.
  static const String defaultDialCode = '+91';
}
