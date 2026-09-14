import 'dart:async';

import 'package:get/get.dart';

import '../core/constants/auth_constants.dart';
import '../core/network/api_exception.dart';
import '../core/storage/challenge_storage.dart';
import '../core/utils/auth_errors.dart';
import '../data/models/otp_models.dart';
import '../data/repositories/auth_repository.dart';
import '../data/repositories/provider_repository.dart';
import 'auth_controller.dart';

/// What `verify` decided. The *server* picks the branch, not the client:
/// there is no way to know whether a number is registered until its code has
/// been checked.
enum OtpOutcome { signedIn, needsProfile }

/// Drives the one-entry-point sign-in: phone → code → (only for a number the
/// server reports as new) name + role.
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
  })  : _repo = repository,
        _auth = auth,
        _challenges = challenges,
        _provider = provider;

  final AuthRepository _repo;
  final AuthController _auth;
  final ChallengeStorage _challenges;

  /// Used for exactly one thing: writing a new creator's gender onto their
  /// profile straight after signup. `/api/auth/signup/complete` has no gender
  /// field, and `PATCH /api/provider/me` is the documented place for it.
  final ProviderRepository _provider;

  /// Observable state.
  final RxBool busy = false.obs;
  final Rxn<OtpChallenge> challenge = Rxn<OtpChallenge>();
  final RxList<OtpChannel> channels = <OtpChannel>[].obs;

  /// Seconds left on the server's resend cooldown, ticked down once a second.
  final RxInt resendIn = 0.obs;

  /// Proves control of a phone number for 15 minutes and nothing more. It is
  /// not a session token and never touches disk.
  String? _signupToken;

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
        final result =
            await _repo.resendCode(challenge: current, channel: channel);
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
  /// The screen asks for a **gender**, not a role: a woman signing up is a
  /// creator, a man is a member, and [AuthConstants.roleForGender] is the one
  /// place that mapping lives. The role is what the signup endpoint takes; the
  /// gender itself is written to the creator profile immediately afterwards,
  /// because `/api/auth/signup/complete` has nowhere to put it.
  Future<void> completeSignup({
    required String name,
    required String gender,
    String? email,
  }) async {
    final token = _signupToken;
    if (token == null || token.isEmpty) {
      throw const AuthFlowException(
        'That took a little too long. Let\'s verify your number again.',
        action: AuthErrorAction.restart,
      );
    }

    final role = AuthConstants.roleForGender(gender);

    await _run(() async {
      try {
        final session = await _repo.completeSignup(
          signupToken: token,
          name: name,
          role: role,
          email: email,
        );
        await _auth.applySession(session);
        _finish();
      } on ApiException catch (e) {
        throw AuthErrors.signup(e);
      }

      // Best effort, and deliberately after the session is live: a creator
      // whose gender did not save is still signed in and can set it in the
      // profile editor, so failing the whole signup over it would be wrong.
      if (role == AuthConstants.roleServiceProvider) {
        try {
          await _provider.updateProfile(gender: gender);
        } on ApiException catch (_) {
          // Nothing to show — the editor is one tap from the console.
        }
      }
    });
  }

  /// Abandons the current attempt — the user changed their number, the
  /// challenge died, or sign-in completed. Always safe to call.
  Future<void> reset() async {
    _stopTicker();
    challenge.value = null;
    _signupToken = null;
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
    resendIn.value = 0;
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
