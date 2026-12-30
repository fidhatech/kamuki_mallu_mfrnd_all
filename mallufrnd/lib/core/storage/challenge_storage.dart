import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../../data/models/otp_models.dart';

/// Keeps the in-progress sign-in alive across process death.
///
/// Android happily kills the app while the user is in Messages copying the
/// code. If the `challengeId` only lived in view state they would come back to
/// a blank phone screen having already burned one of their five hourly
/// requests. A challenge id is not a secret, so plain preferences are fine.
class ChallengeStorage {
  static const _key = 'otp_challenge';

  Future<void> save(OtpChallenge challenge) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, jsonEncode(challenge.toJson()));
  }

  /// Returns the stored challenge, or `null` if there is none or it has
  /// already expired (in which case it is cleaned up on the way out).
  Future<OtpChallenge?> read() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    if (raw == null) return null;
    try {
      final challenge =
          OtpChallenge.fromStored(jsonDecode(raw) as Map<String, dynamic>);
      if (challenge.challengeId.isEmpty || challenge.isExpired) {
        await clear();
        return null;
      }
      return challenge;
    } catch (_) {
      await clear();
      return null;
    }
  }

  Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
  }
}
