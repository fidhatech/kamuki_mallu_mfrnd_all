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

  /// One app for both sides: a man signs up as a member (`user`) who browses
  /// and calls hosts; a woman signs up as a host (`service_provider`) and gets
  /// the creator studio. Existing accounts of either role sign in as they are.
  static String roleForGender(String gender) =>
      gender == genderFemale ? roleServiceProvider : roleUser;

  /// Dial code assumed when the user types a bare national number. The
  /// backend makes the same assumption.
  static const String defaultDialCode = '+91';
}
