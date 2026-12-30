import 'dart:convert';
import 'dart:io' show Platform;
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';

/// What a Sign in with Apple produced: the Firebase ID token for
/// `POST /api/auth/apple`, and the name Apple shares — on the very first
/// sign-in only — for prefilling the signup form.
class AppleSignInResult {
  const AppleSignInResult({required this.idToken, this.name});
  final String idToken;
  final String? name;
}

/// Sign in with Apple, used only to prove an Apple account to the backend —
/// the same shape as [GoogleAuthService]: Apple's native sheet, then Firebase
/// Auth, then the Firebase ID token goes to the backend and no Firebase session
/// is kept.
///
/// iOS only. App Store guideline 4.8 requires it beside Google sign-in there.
class AppleAuthService {
  AppleAuthService._();

  static bool get isSupported => !kIsWeb && Platform.isIOS;

  /// Returns `null` when the user closed Apple's sheet. Throws
  /// [SignInWithAppleException] / [FirebaseAuthException] on real failures.
  static Future<AppleSignInResult?> signIn() async {
    final apple = await _appleCredential();
    if (apple == null) return null;

    try {
      final result = await FirebaseAuth.instance.signInWithCredential(
        _firebaseCredential(apple),
      );
      final idToken = await result.user?.getIdToken();
      if (idToken == null) return null;
      final name = [
        apple.credential.givenName,
        apple.credential.familyName,
      ].whereType<String>().where((part) => part.trim().isNotEmpty).join(' ');
      return AppleSignInResult(
        idToken: idToken,
        name: name.isEmpty ? null : name,
      );
    } finally {
      await _signOut();
    }
  }

  /// Revokes this app's Sign in with Apple tokens, which Apple requires when
  /// an account made with it is deleted. Asks the user to confirm with Apple
  /// once more (the revocation needs a fresh authorization code). Best effort:
  /// never throws, because the account itself is already gone by then.
  ///
  /// Needs the Apple provider in Firebase Authentication to have the Apple
  /// Team ID, Key ID and private key filled in; without them Firebase refuses
  /// the revocation and this only logs.
  static Future<void> revoke() async {
    if (!isSupported) return;
    try {
      final apple = await _appleCredential();
      if (apple == null) return;
      await FirebaseAuth.instance.signInWithCredential(
        _firebaseCredential(apple),
      );
      await FirebaseAuth.instance.revokeTokenWithAuthorizationCode(
        apple.credential.authorizationCode,
      );
    } catch (e) {
      debugPrint('Apple token revocation failed: $e');
    } finally {
      await _signOut();
    }
  }

  static Future<({AuthorizationCredentialAppleID credential, String rawNonce})?>
  _appleCredential() async {
    // Apple signs the SHA-256 of the nonce into its ID token; Firebase checks
    // it against the raw one, so a replayed token can't be used.
    final rawNonce = _nonce();
    try {
      final credential = await SignInWithApple.getAppleIDCredential(
        scopes: [
          AppleIDAuthorizationScopes.email,
          AppleIDAuthorizationScopes.fullName,
        ],
        nonce: sha256.convert(utf8.encode(rawNonce)).toString(),
      );
      return (credential: credential, rawNonce: rawNonce);
    } on SignInWithAppleAuthorizationException catch (e) {
      if (e.code == AuthorizationErrorCode.canceled) return null;
      rethrow;
    }
  }

  static OAuthCredential _firebaseCredential(
    ({AuthorizationCredentialAppleID credential, String rawNonce}) apple,
  ) {
    final idToken = apple.credential.identityToken;
    if (idToken == null) {
      throw const SignInWithAppleAuthorizationException(
        code: AuthorizationErrorCode.unknown,
        message: 'Apple returned no identity token',
      );
    }
    return AppleAuthProvider.credentialWithIDToken(
      idToken,
      apple.rawNonce,
      AppleFullPersonName(
        givenName: apple.credential.givenName,
        familyName: apple.credential.familyName,
      ),
    );
  }

  static String _nonce([int length = 32]) {
    const charset =
        '0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._';
    final random = Random.secure();
    return List.generate(
      length,
      (_) => charset[random.nextInt(charset.length)],
    ).join();
  }

  static Future<void> _signOut() async {
    try {
      await FirebaseAuth.instance.signOut();
    } catch (e) {
      debugPrint('Firebase sign-out failed: $e');
    }
  }
}
