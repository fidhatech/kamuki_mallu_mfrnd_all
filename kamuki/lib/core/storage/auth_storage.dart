import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../data/models/user_model.dart';

/// Persists the session across app launches.
///
/// The JWT is a 30-day bearer credential — whoever holds it *is* the user — so
/// it goes in the Keychain on iOS and EncryptedSharedPreferences on Android,
/// never in plain preferences. The cached user object is not a credential and
/// stays in ordinary preferences; it is only a placeholder until
/// `GET /api/auth/me` answers on launch.
class AuthStorage {
  AuthStorage({FlutterSecureStorage? secureStorage})
      : _secure = secureStorage ??
            const FlutterSecureStorage(
              aOptions: AndroidOptions(encryptedSharedPreferences: true),
              iOptions: IOSOptions(
                accessibility: KeychainAccessibility.first_unlock_this_device,
              ),
            );

  static const _tokenKey = 'auth_token';
  static const _userKey = 'auth_user';

  /// How long any secure-storage call is given before we give up on it. A
  /// keychain read after first unlock is near-instant; an answer that never
  /// arrives must not strand the user on the splash screen.
  static const _storageTimeout = Duration(seconds: 5);

  final FlutterSecureStorage _secure;

  Future<void> saveSession({
    required String token,
    required UserModel user,
  }) async {
    await writeToken(token);
    await saveUser(user);
  }

  Future<void> writeToken(String token) async {
    try {
      await _secure
          .write(key: _tokenKey, value: token)
          .timeout(_storageTimeout);
    } catch (e) {
      // The user is signed in either way — they just won't be next launch.
      // Better that than a sign-in that hangs on a wedged keystore.
      debugPrint('secure storage write failed: $e');
    }
  }

  Future<void> saveUser(UserModel user) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_userKey, jsonEncode(user.toJson()));
  }

  Future<String?> readToken() async {
    try {
      return await _secure.read(key: _tokenKey).timeout(_storageTimeout);
    } on TimeoutException {
      // The entry may be perfectly good, just slow to answer — so don't
      // delete it. Showing sign-in beats stranding the user on the splash.
      debugPrint('secure storage read timed out');
      return null;
    } catch (e) {
      // A corrupt keystore entry — app restored onto a new device, key
      // rotated — throws rather than reading back null. Nothing in a token we
      // can't decrypt is recoverable, so drop it and sign in again.
      debugPrint('secure storage read failed: $e');
      await _delete(_tokenKey);
      return null;
    }
  }

  Future<UserModel?> readUser() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_userKey);
    if (raw == null) return null;
    try {
      return UserModel.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  Future<void> clear() async {
    await _delete(_tokenKey);
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_userKey);
  }

  /// Signing out must not be able to hang or throw — the in-memory session is
  /// already gone by the time this runs.
  Future<void> _delete(String key) async {
    try {
      await _secure.delete(key: key).timeout(_storageTimeout);
    } catch (e) {
      debugPrint('secure storage delete failed: $e');
    }
  }
}
