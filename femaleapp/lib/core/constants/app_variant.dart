import 'auth_constants.dart';

/// Which half of the product this build is. The two apps share one backend; this build
/// only ever signs up, signs in or shows female hosts (`service_provider`).
class AppVariant {
  AppVariant._();

  /// The only gender this app offers. The signup screen never shows a choice.
  static const String gender = AuthConstants.genderFemale;

  /// The only role allowed to use this app.
  static const String role = AuthConstants.roleServiceProvider;

  /// Shown when an account of the other role tries to sign in here.
  static const String wrongAppMessage =
      'This number is registered on the MalluFriend app. '
      'Please sign in there, or use a different number.';
}
