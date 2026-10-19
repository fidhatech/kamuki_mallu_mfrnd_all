import 'dart:io' show Platform;

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';

/// Google sign-in, used only to prove a Google account to the backend.
///
/// The Google account picker hands back a Google ID token, Firebase Auth turns
/// it into a Firebase ID token, and that is what `POST /api/auth/google`
/// verifies. The app keeps no Firebase or Google session of its own afterwards
/// — the backend JWT is the session, exactly as for phone sign-in — so both are
/// signed out straight away, and the next sign-in shows the account picker
/// again.
///
/// Android and iOS. On iOS the client id comes from GoogleService-Info.plist
/// (`CLIENT_ID`) and Google returns to the app through the `REVERSED_CLIENT_ID`
/// URL scheme in Info.plist; App Store guideline 4.8 also needs Sign in with
/// Apple beside it there — see [AppleAuthService].
class GoogleAuthService {
  GoogleAuthService._();

  static bool get isSupported =>
      !kIsWeb && (Platform.isAndroid || Platform.isIOS);

  static Future<void>? _initialized;

  /// Returns the Firebase ID token, or `null` when the user closed the picker.
  /// Throws [GoogleSignInException] / [FirebaseAuthException] on real failures.
  static Future<String?> signIn() async {
    // Android reads the web client id from `default_web_client_id`, which the
    // google-services plugin generates from google-services.json; iOS reads
    // CLIENT_ID from GoogleService-Info.plist.
    await (_initialized ??= GoogleSignIn.instance.initialize());

    final GoogleSignInAccount account;
    try {
      account = await GoogleSignIn.instance.authenticate();
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled) return null;
      rethrow;
    }

    final idToken = account.authentication.idToken;
    if (idToken == null) {
      throw const GoogleSignInException(
        code: GoogleSignInExceptionCode.unknownError,
        description: 'Google returned no ID token',
      );
    }

    final auth = FirebaseAuth.instance;
    try {
      final result = await auth.signInWithCredential(
        GoogleAuthProvider.credential(idToken: idToken),
      );
      return await result.user?.getIdToken();
    } finally {
      await _signOut();
    }
  }

  static Future<void> _signOut() async {
    try {
      await FirebaseAuth.instance.signOut();
      await GoogleSignIn.instance.signOut();
    } catch (e) {
      debugPrint('Google sign-out failed: $e');
    }
  }
}
