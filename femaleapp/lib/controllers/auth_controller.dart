import 'package:get/get.dart';

import '../core/constants/app_variant.dart';
import '../core/network/api_client.dart';
import '../core/network/api_exception.dart';
import '../core/network/socket_service.dart';
import '../core/notifications/call_notification_service.dart';
import '../core/notifications/push_service.dart';
import '../core/notifications/stay_online_service.dart';
import '../core/storage/auth_storage.dart';
import '../core/storage/challenge_storage.dart';
import '../data/models/otp_models.dart';
import '../data/models/user_model.dart';
import '../data/repositories/auth_repository.dart';
import '../views/auth/phone_view.dart';
import 'notifications_controller.dart';
import 'otp_controller.dart';

enum AuthStatus { unknown, authenticated, unauthenticated }

/// Owns the *session*: who is signed in, the bearer token behind every
/// request, and the realtime connection tied to it.
///
/// It deliberately knows nothing about phone numbers or one-time codes — that
/// is [OtpController]'s job, which hands a finished [AuthSession] here.
class AuthController extends GetxController {
  AuthController({
    required ApiClient api,
    required AuthRepository repository,
    required AuthStorage storage,
    required ChallengeStorage challenges,
    required SocketService socket,
  })  : _api = api,
        _repo = repository,
        _storage = storage,
        _challenges = challenges,
        _socket = socket;

  final ApiClient _api;
  final AuthRepository _repo;
  final AuthStorage _storage;
  final ChallengeStorage _challenges;
  final SocketService _socket;

  /// Observable state.
  final Rx<AuthStatus> status = AuthStatus.unknown.obs;
  final Rxn<UserModel> user = Rxn<UserModel>();

  /// Restores a persisted session. Returns `true` when the token is still good
  /// so the splash can route straight into the app.
  ///
  /// The stored token is *verified* against `GET /api/auth/me` rather than
  /// decoded locally: only the server knows whether the account still exists.
  Future<bool> bootstrap() async {
    final token = await _storage.readToken();
    if (token == null || token.isEmpty) {
      status.value = AuthStatus.unauthenticated;
      return false;
    }

    _api.setAuthToken(token);
    try {
      final fresh = await _repo.me();
      // Host app only: a saved member (`user`) session is dropped, never
      // resumed, so the app lands on the phone screen.
      if (fresh.role != AppVariant.role) {
        await _clearSession();
        return false;
      }
      _beginSession(token, fresh);
      await _storage.saveUser(fresh);
      return true;
    } on ApiException catch (e) {
      if (e.statusCode == 401) {
        // Expired or invalidated. There is no refresh token, so the only move
        // is to sign in again.
        await _clearSession();
        return false;
      }
      // The server is unreachable rather than rejecting us — a flaky network
      // on launch should not log anyone out. Run on the cached user and let
      // the next 401 from any endpoint sort it out.
      final cached = await _storage.readUser();
      if (cached == null || cached.role != AppVariant.role) {
        await _clearSession();
        return false;
      }
      _beginSession(token, cached);
      return true;
    }
  }

  /// Adopts a session produced by the OTP flow: verification of an existing
  /// number, or a completed signup.
  Future<void> applySession(AuthSession session) async {
    await _storage.saveSession(token: session.token, user: session.user);
    await _challenges.clear();
    _beginSession(session.token, session.user);
  }

  /// Adopts a freshly fetched account without touching the session token —
  /// used after a self-service profile edit (the post-signup photo upload,
  /// today) so the cached user stays in sync with what the server now has.
  Future<void> adoptUser(UserModel account) async {
    user.value = account;
    await _storage.saveUser(account);
  }

  /// Re-reads the signed-in account from `GET /api/auth/me`.
  ///
  /// This is what pull-to-refresh on the profile runs. A failure is
  /// deliberately silent: the screen is already showing the last good copy of
  /// the account, and a token that has actually died is handled by the `401`
  /// hook below rather than by this call.
  Future<void> refreshAccount() async {
    try {
      await adoptUser(await _repo.me());
    } on ApiException catch (_) {
      // Keep what is on screen.
    }
  }

  /// User-initiated sign-out.
  Future<void> logout() async {
    status.value = AuthStatus.unauthenticated;
    await _clearSession();
  }

  /// Permanently deletes the signed-in account, then tears the session down
  /// exactly like a sign-out. A failure (e.g. a `409` for a pending
  /// withdrawal) is rethrown untouched and the session is left intact.
  Future<void> deleteAccount() async {
    await _repo.deleteAccount();
    status.value = AuthStatus.unauthenticated;
    await _clearSession();
  }

  /// Installed on [ApiClient] once a session exists: any `401` from an
  /// authenticated endpoint means the token is dead, and with no refresh flow
  /// there is nothing to retry with.
  void _handleUnauthorized() {
    if (status.value == AuthStatus.unauthenticated) return;
    status.value = AuthStatus.unauthenticated;
    _clearSession();
    Get.offAll(() => const PhoneView());
  }

  void _beginSession(String token, UserModel account) {
    _api.setAuthToken(token);
    _api.onUnauthorized = _handleUnauthorized;
    user.value = account;
    status.value = AuthStatus.authenticated;
    _connectRealtime(token);
    // Not awaited: registering a push token must never hold up sign-in.
    PushService.instance.register(_api, isCreator: account.isServiceProvider);
    // The Profile → Notifications badge for this account.
    if (Get.isRegistered<NotificationsController>()) {
      Get.find<NotificationsController>().refreshUnread();
    }
  }

  /// Tears everything session-shaped down: socket, token, cached user and any
  /// half-finished sign-in.
  Future<void> _clearSession() async {
    // The socket goes first and unconditionally. It is what the server counts
    // as "online": left open, the signed-out account keeps showing as live in
    // discovery to whoever signs in next on this phone. It used to close only
    // after the push unregister below, so anything that threw there skipped it.
    _socket.disconnect();
    // Nobody is online on this phone any more, so nothing keeps it running.
    StayOnlineService.stop();
    // Then, while the bearer token is still set: a phone that changes hands
    // must stop receiving this account's notifications. Best effort — a failure
    // here must not leave the rest of the old session in place.
    try {
      await PushService.instance.unregister();
    } catch (_) {}
    if (Get.isRegistered<NotificationsController>()) {
      Get.find<NotificationsController>().clear();
    }
    _api.setAuthToken(null);
    user.value = null;
    status.value = AuthStatus.unauthenticated;
    await _storage.clear();
    await _challenges.clear();
    // Drop any half-finished sign-in too, including the in-memory signup
    // token — otherwise the next visit to the code screen resumes a challenge
    // that belongs to the session we just tore down.
    if (Get.isRegistered<OtpController>()) {
      await Get.find<OtpController>().reset();
    }
  }

  /// Opens the signaling socket. Handlers live in [SocketService] and are
  /// re-bound automatically on every (re)connect, so nothing needs to be
  /// registered here — the controllers did that when they were constructed.
  void _connectRealtime(String token) {
    // The permission prompt itself is the launch's job (PushService
    // .requestLaunchPermissions) — this may run with the app woken in the
    // background by an incoming call, where nobody would see it.
    CallNotificationService.instance.init(requestPermission: false);
    _socket.connect(token);
  }
}
