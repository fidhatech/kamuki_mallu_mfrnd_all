import 'dart:async';
import 'dart:io';

import 'package:get/get.dart';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';

import '../core/analytics/meta_app_events_service.dart';
import '../core/auth/apple_auth_service.dart';
import '../core/auth/google_auth_service.dart';
import '../core/constants/auth_constants.dart';
import '../core/media/upload_service.dart';
import '../core/network/api_exception.dart';
import '../core/storage/challenge_storage.dart';
import '../core/utils/auth_errors.dart';
import '../data/models/media_model.dart';
import '../data/models/otp_models.dart';
import '../data/repositories/auth_repository.dart';
import '../data/repositories/provider_repository.dart';
import 'auth_controller.dart';
import '../views/home/widgets/welcome_gift_sheet.dart';

/// What `verify` decided. The *server* picks the branch, not the client:
/// there is no way to know whether a number is registered until its code has
/// been checked.
enum OtpOutcome { signedIn, needsProfile }

/// Drives the one-entry-point sign-in: phone → code → (only for a number the
/// server reports as new) name + role. Google and Apple sign-in are the other
/// ways in: they replace the phone and code steps and join the same signup
/// step.
///
/// Every method here throws [AuthFlowException] with copy that is safe to put
/// in front of a user, and an [AuthErrorAction] saying where the flow should
/// go next.
class OtpController extends GetxController {
  OtpController({
    required AuthRepository repository,
    required AuthController auth,
    required ChallengeStorage challenges,
    required ProviderRepository provider,
    required UploadService uploads,
  })  : _repo = repository,
        _auth = auth,
        _challenges = challenges,
        _provider = provider,
        _uploads = uploads;

  final AuthRepository _repo;
  final AuthController _auth;
  final ChallengeStorage _challenges;

  /// Used for exactly one thing: writing a new creator's gender onto their
  /// profile straight after signup. `/api/auth/signup/complete` has no gender
  /// field, and `PATCH /api/provider/me` is the documented place for it.
  final ProviderRepository _provider;

  /// For the optional profile photo picked on the same screen — see
  /// [completeSignup]'s `photo` parameter.
  final UploadService _uploads;

  /// Observable state.
  final RxBool busy = false.obs;
  final Rxn<OtpChallenge> challenge = Rxn<OtpChallenge>();
  final RxList<OtpChannel> channels = <OtpChannel>[].obs;

  /// Seconds left on the server's resend cooldown, ticked down once a second.
  final RxInt resendIn = 0.obs;

  /// Proves control of a phone number for 15 minutes and nothing more. It is
  /// not a session token and never touches disk.
  String? _signupToken;

  /// Set while a signup that started from Google / Apple sign-in is in
  /// progress: `Google` or `Apple`, plus the profile name and verified email
  /// for the signup form to show.
  String? _socialProvider;
  String? _socialName;
  String? _socialEmail;

  String? get socialProvider => _socialProvider;
  bool get viaSocial => _socialProvider != null;
  String? get socialName => _socialName;
  String? get socialEmail => _socialEmail;

  Timer? _ticker;

  bool get canResend => resendIn.value == 0 && !busy.value;

  /// The E.164 number the server normalised our input to — that is what the
  /// code screen should display, not what the user typed.
  String get phone => challenge.value?.phone ?? '';

  /// Channels other than the one already used, for the fallback buttons.
  List<OtpChannel> get fallbackChannels {
    final used = challenge.value?.channel;
    return channels.where((c) => c.name != used).toList();
  }

  /// The configured channel with this name, if the backend offers it.
  OtpChannel? channelNamed(String? name) {
    if (name == null) return null;
    for (final channel in channels) {
      if (channel.name == name) return channel;
    }
    return null;
  }

  @override
  void onClose() {
    _ticker?.cancel();
    super.onClose();
  }

  /// Fetched once when the auth flow opens. Failure is not fatal — SMS is
  /// always configured, so we fall back to it rather than blocking sign-in.
  Future<void> loadChannels() async {
    if (channels.isNotEmpty) return;
    try {
      final result = await _repo.channels();
      if (result.channels.isNotEmpty) channels.assignAll(result.channels);
    } on ApiException {
      channels.assignAll(const [OtpChannel(name: 'sms', label: 'SMS')]);
    }
  }

  /// Called on cold start. Returns `true` when a still-valid challenge was
  /// restored, so the app can drop the user back on the code screen instead of
  /// making them burn another of their five hourly requests.
  Future<bool> restorePendingChallenge() async {
    final stored = await _challenges.read();
    if (stored == null) return false;
    _adopt(stored, persist: false);
    return true;
  }

  /// Step 1. The response is identical for registered, unregistered and
  /// bypass numbers, so nothing here reveals whether an account exists.
  Future<void> requestCode(String e164, {String? channel}) async {
    await _run(() async {
      try {
        final result = await _repo.requestCode(phone: e164, channel: channel);
        _adopt(result);
      } on ApiException catch (e) {
        final mapped = AuthErrors.request(e);
        if (mapped.action == AuthErrorAction.channelUnavailable) {
          _dropChannel(channel);
        }
        throw mapped;
      }
    });
  }

  /// Step 2. Returns whether the number already had an account.
  Future<OtpOutcome> verify(String code) async {
    final current = challenge.value;
    if (current == null) {
      throw const AuthFlowException(
        'That sign-in attempt is no longer valid. Let\'s start again.',
        action: AuthErrorAction.restart,
      );
    }

    return _run(() async {
      try {
        final result = await _repo.verifyCode(
          challengeId: current.challengeId,
          code: code,
        );
        if (result.isNewUser) {
          _signupToken = result.signupToken;
          return OtpOutcome.needsProfile;
        }
        await _auth.applySession(result.session!);
        _finish();
        return OtpOutcome.signedIn;
      } on ApiException catch (e) {
        throw AuthErrors.verify(e);
      }
    });
  }

  /// The Google way in. Returns `null` when the user closed the Google
  /// account picker, so the caller can quietly stay on the sign-in screen.
  Future<OtpOutcome?> signInWithGoogle() {
    return _socialSignIn(
      provider: 'Google',
      providerToken: () async {
        try {
          final idToken = await GoogleAuthService.signIn();
          return idToken == null ? null : (idToken: idToken, name: null);
        } on GoogleSignInException catch (e) {
          debugPrint('Google sign-in failed: ${e.code} ${e.description}');
          throw const AuthFlowException(
            'Google sign-in didn\'t work. Please try again.',
          );
        }
      },
      exchange: (idToken) => _repo.googleSignIn(idToken: idToken),
    );
  }

  /// The Apple way in (iOS). Returns `null` when the user closed Apple's
  /// sheet.
  Future<OtpOutcome?> signInWithApple() {
    return _socialSignIn(
      provider: 'Apple',
      providerToken: () async {
        try {
          final result = await AppleAuthService.signIn();
          return result == null
              ? null
              : (idToken: result.idToken, name: result.name);
        } on SignInWithAppleException catch (e) {
          debugPrint('Apple sign-in failed: $e');
          throw const AuthFlowException(
            'Apple sign-in didn\'t work. Please try again.',
          );
        }
      },
      exchange: (idToken) => _repo.appleSignIn(idToken: idToken),
    );
  }

  /// Shared by Google and Apple: get a Firebase ID token from the provider,
  /// exchange it for a session or a signup token, and remember what the
  /// signup form needs. [providerToken] may hand back a name of its own
  /// (Apple shares it only with the app, never in the token).
  Future<OtpOutcome?> _socialSignIn({
    required String provider,
    required Future<({String idToken, String? name})?> Function() providerToken,
    required Future<OtpVerifyResult> Function(String idToken) exchange,
  }) {
    return _run(() async {
      final ({String idToken, String? name})? token;
      try {
        token = await providerToken();
      } on FirebaseAuthException catch (e) {
        debugPrint('Firebase sign-in failed: ${e.code} ${e.message}');
        throw AuthFlowException(
          '$provider sign-in didn\'t work. Please try again.',
        );
      }
      if (token == null) return null;

      try {
        final result = await exchange(token.idToken);
        if (result.isNewUser) {
          await reset();
          _signupToken = result.signupToken;
          _socialProvider = provider;
          _socialName = result.name ?? token.name;
          _socialEmail = result.email;
          return OtpOutcome.needsProfile;
        }
        await _auth.applySession(result.session!);
        _finish();
        return OtpOutcome.signedIn;
      } on ApiException catch (e) {
        throw AuthErrors.social(e, provider);
      }
    });
  }

  /// Re-delivers the **same** code, optionally on another channel. It does not
  /// issue a new one, so a late SMS and a WhatsApp message always agree.
  Future<void> resend({String? channel}) async {
    final current = challenge.value;
    if (current == null) {
      throw const AuthFlowException(
        'That sign-in attempt is no longer valid. Let\'s start again.',
        action: AuthErrorAction.restart,
      );
    }

    await _run(() async {
      try {
        final result = await _repo.resendCode(
          challenge: current,
          channel: channel,
        );
        _adopt(result);
      } on ApiException catch (e) {
        final mapped = AuthErrors.resend(e);
        if (mapped.action == AuthErrorAction.channelUnavailable) {
          _dropChannel(channel);
        }
        throw mapped;
      }
    });
  }

  /// Step 3, reached only when the server said the number was new.
  ///
  /// The screen asks for a **gender**, not a role: male is a member (`user`),
  /// female a host (`service_provider`); [AuthConstants.roleForGender] is the
  /// one place that mapping lives. The role is what the signup endpoint takes; the
  /// gender itself is written to the creator profile immediately afterwards,
  /// because `/api/auth/signup/complete` has nowhere to put it.
  ///
  /// Returns the account's role so the caller (the wizard) knows which steps
  /// come next — a plain `user` needs date of birth and a photo; a
  /// `service_provider` also needs pricing and availability. Nothing here
  /// blocks reaching the app: the session is live the moment this returns,
  /// and every step after this one is resumable from `profileComplete`.
  Future<String> completeSignup({
    required String name,
    required String gender,
    String? email,
  }) async {
    final token = _signupToken;
    final provider = _socialProvider;
    if (token == null || token.isEmpty) {
      throw const AuthFlowException(
        'That took a little too long. Let\'s verify your number again.',
        action: AuthErrorAction.restart,
      );
    }

    final role = AuthConstants.roleForGender(gender);

    return _run(() async {
      try {
        final session = await _repo.completeSignup(
          signupToken: token,
          name: name,
          role: role,
          email: email,
        );
        await _auth.applySession(session);
        // Celebrated once the home screen is up, after onboarding.
        WelcomeGift.pending = session.welcomeBonus;
        _finish();
        // The account exists now, and only a new number gets here — this is
        // the one place a Meta registration is counted. Gender is added on
        // top of what the session start already identified.
        unawaited(() async {
          await MetaAppEventsService.identify(
            userId: session.user.id,
            gender: gender,
          );
          await MetaAppEventsService.logCompletedRegistration(
            method: provider?.toLowerCase() ?? 'phone',
            role: role,
          );
        }());
      } on ApiException catch (e) {
        throw AuthErrors.signup(e, provider: provider);
      }

      // Best effort, and deliberately after the session is live: a gender
      // that failed to save is still a signed-in account, and gender itself
      // is editable from the console afterwards.
      if (role == AuthConstants.roleServiceProvider) {
        try {
          await _provider.updateProfile(gender: gender);
        } on ApiException catch (_) {
          // Nothing to show — the editor is one tap from the console.
        }
      }

      return role;
    });
  }

  /// Wizard step: date of birth, plain `user` accounts only — a
  /// `service_provider` sets theirs via [ProviderConsoleController.saveProfile]
  /// instead, since it lives on their creator profile, not the account.
  Future<void> setDateOfBirth(DateTime dateOfBirth) async {
    await _run(() async {
      try {
        final account = await _repo.updateProfile(dateOfBirth: dateOfBirth);
        await _auth.adoptUser(account);
      } on ApiException catch (e) {
        throw AuthErrors.profile(e);
      }
    });
  }

  /// Wizard step: the account-level photo — a plain `user`'s only photo. A
  /// `service_provider` uploads theirs through
  /// [ProviderConsoleController.uploadPhoto] instead, straight onto their
  /// public creator profile; that field is what every peer look-up actually
  /// resolves once a `ServiceProviderProfile` exists, so this one would be
  /// dead weight for that role.
  Future<void> setPhoto(File photo) async {
    await _run(() async {
      try {
        final mediaId = await _uploads.upload(
          file: photo,
          kind: MediaKind.profilePhoto,
        );
        final account = await _repo.updateProfile(profilePhotoId: mediaId);
        await _auth.adoptUser(account);
      } on ApiException catch (e) {
        throw AuthErrors.profile(e);
      } catch (_) {
        throw const AuthFlowException('Upload failed. Please try again.');
      }
    });
  }

  /// Abandons the current attempt — the user changed their number, the
  /// challenge died, or sign-in completed. Always safe to call.
  Future<void> reset() async {
    _stopTicker();
    challenge.value = null;
    _signupToken = null;
    _clearSocial();
    resendIn.value = 0;
    await _challenges.clear();
  }

  /// Stores a challenge, persists it against process death, and restarts the
  /// countdown from the server's cooldown.
  void _adopt(OtpChallenge value, {bool persist = true}) {
    challenge.value = value;
    if (persist) _challenges.save(value);
    _startTicker(value);
  }

  /// Sign-in completed: drop the flow state. The persisted challenge is
  /// already cleared by [AuthController.applySession].
  void _finish() {
    _stopTicker();
    challenge.value = null;
    _signupToken = null;
    _clearSocial();
    resendIn.value = 0;
  }

  void _clearSocial() {
    _socialProvider = null;
    _socialName = null;
    _socialEmail = null;
  }

  /// The server's cooldown is authoritative; we only render it. Recomputing
  /// from [OtpChallenge.secondsUntilResend] each tick keeps the countdown
  /// honest even if the app was backgrounded and the timer starved.
  void _startTicker(OtpChallenge value) {
    _stopTicker();
    resendIn.value = value.secondsUntilResend;
    if (resendIn.value == 0) return;
    _ticker = Timer.periodic(const Duration(seconds: 1), (timer) {
      final remaining = challenge.value?.secondsUntilResend ?? 0;
      resendIn.value = remaining;
      if (remaining == 0) _stopTicker();
    });
  }

  void _stopTicker() {
    _ticker?.cancel();
    _ticker = null;
  }

  /// A `400` for a channel means it isn't configured server-side. Hide the
  /// button rather than letting the user hit the same wall twice.
  void _dropChannel(String? name) {
    if (name == null || name == AuthConstants.defaultChannel) return;
    channels.removeWhere((c) => c.name == name);
  }

  /// Toggles [busy] around a network action, letting [AuthFlowException]
  /// bubble up to the view.
  Future<T> _run<T>(Future<T> Function() action) async {
    busy.value = true;
    try {
      return await action();
    } finally {
      busy.value = false;
    }
  }
}
