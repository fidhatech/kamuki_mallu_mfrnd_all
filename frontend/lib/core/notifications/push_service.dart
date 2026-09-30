import 'dart:async';
import 'dart:io' show Platform;
import 'dart:ui' show DartPluginRegistrant;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart'
    show NotificationResponse;
import 'package:get/get.dart';

import '../../controllers/call_controller.dart';
import '../../controllers/home_shell_controller.dart';
import '../../views/chat/chat_thread_view.dart';
import '../../views/creator_console/subscribers_view.dart';
import '../../views/home/home_tab.dart';
import '../../views/subscriptions/subscriptions_view.dart';
import '../config/app_config.dart';
import '../constants/api_constants.dart';
import '../network/api_client.dart';
import '../network/api_exception.dart';
import '../storage/auth_storage.dart';
import 'call_notification_service.dart';
import '../../controllers/wallet_controller.dart';

/// FCM's background entry point. Must be a top-level function — the plugin
/// starts it in its own isolate, with none of the app's state.
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp();
  await CallNotificationService.instance.init(requestPermission: false);
  await PushService.display(message.data);
}

/// A notification button tapped while the app is killed. Top-level for the
/// same reason as [firebaseBackgroundHandler]: it runs in a fresh isolate.
@pragma('vm:entry-point')
void notificationActionBackground(NotificationResponse response) {
  DartPluginRegistrant.ensureInitialized();
  final data = CallNotificationService.decode(response.payload);
  final action = response.actionId;
  if (data == null || action == null) return;
  NotificationActions.run(action, data, response.input);
}

/// What a notification button does without the app on screen. Plain REST
/// with the stored session token — there is no socket in a background
/// isolate, which is why the backend has REST twins of `call:reject` and
/// `chat:message:send`.
class NotificationActions {
  NotificationActions._();

  static Future<void> run(
    String action,
    Map<String, dynamic> data,
    String? input,
  ) async {
    final token = await AuthStorage().readToken();
    if (token == null || token.isEmpty) return;
    final api = ApiClient()..setAuthToken(token);

    switch (action) {
      case CallNotificationService.actionDecline:
        final callId = data['callId']?.toString();
        if (callId == null) return;
        await CallNotificationService.instance.cancel();
        try {
          await api.post(ApiConstants.callReject(callId));
        } catch (_) {
          // Already answered, missed or cancelled — nothing left to decline.
        }
        return;

      case CallNotificationService.actionReply:
        final threadId = data['threadId']?.toString();
        final text = input?.trim() ?? '';
        if (threadId == null || text.isEmpty) return;
        try {
          await api.post(ApiConstants.chatMessages(threadId), body: {
            'body': text,
            // Stable per reply, so a retried request can't post it twice.
            'clientMessageId':
                'notif-${data['messageId']}-${text.hashCode.toUnsigned(32)}',
          });
          await api.post(ApiConstants.chatRead(threadId),
              body: {'upToMessageId': data['messageId']});
        } on ApiException catch (e) {
          // Say so rather than let a reply vanish.
          await CallNotificationService.instance.showMessage(
            title: 'Reply not sent',
            body: e.statusCode == 409
                ? 'Start a chat session in the app to reply to ${data['senderName'] ?? 'them'}.'
                : 'Open the chat to send: "$text"',
            groupKey: PushService.groupKeyFor(data),
            data: data,
          );
        }
        return;

      case CallNotificationService.actionMarkRead:
        final threadId = data['threadId']?.toString();
        if (threadId == null) return;
        try {
          await api.post(ApiConstants.chatRead(threadId),
              body: {'upToMessageId': data['messageId']});
        } catch (_) {}
        return;
    }
  }
}

/// Firebase Cloud Messaging: device registration and what each push does.
///
/// Every push the backend sends is **data-only** (`data.type` says what it
/// is), so this app decides how each one is shown — through
/// [CallNotificationService], the same pipeline the in-app ring already uses.
///
/// A push is a nudge, never a source of truth. Calls still ring over the
/// socket, messages still arrive over it, and every screen still refetches;
/// a push that arrives late, twice, or not at all changes nothing but whether
/// the phone buzzed.
///
/// Degrades to a no-op when Firebase isn't set up (no
/// `android/app/google-services.json`): [available] stays false and [active]
/// stays false, which is what keeps the "keep the app open" notices up.
class PushService {
  PushService._();
  static final PushService instance = PushService._();

  /// Firebase initialised in this build.
  bool available = false;

  /// This install is registered with the backend for the signed-in account.
  /// The creator console and inbox show their "keep the app open" warnings
  /// exactly while this is false.
  final RxBool active = false.obs;

  /// The chat thread currently on screen — its messages don't notify.
  String? openThreadId;

  ApiClient? _api;
  String? _token;
  StreamSubscription<String>? _refreshSub;
  StreamSubscription<RemoteMessage>? _foregroundSub;
  Map<String, dynamic>? _pendingOpen;

  /// A call the user tapped Answer on before its ring reached the socket.
  String? _answerOnRing;

  /// Once, before `runApp`.
  Future<void> init() async {
    if (!AppConfig.pushNotificationsEnabled) return;
    try {
      await Firebase.initializeApp();
      FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
      available = true;
    } catch (e) {
      if (kDebugMode) debugPrint('push disabled: $e');
    }
    CallNotificationService.instance
      ..onTap = _openOrQueue
      ..onAction = _onAction;
    // The app was cold-started by tapping one of our notifications, or its
    // Answer button.
    final launch = await CallNotificationService.instance.launchPayload();
    if (launch != null) {
      if (launch['_action'] == CallNotificationService.actionAnswer) {
        _answerOnRing = launch['callId']?.toString();
      } else {
        _pendingOpen = launch;
      }
    }
  }

  /// On every sign-in and every app start with a restored session. Tokens
  /// rotate, so this also follows `onTokenRefresh` until [unregister].
  Future<void> register(ApiClient api, {required bool isCreator}) async {
    if (!available) return;
    _api = api;
    try {
      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        active.value = false;
        return;
      }
      if (isCreator) {
        await CallNotificationService.instance
            .requestFullScreenIntentPermission();
      }

      _refreshSub ??= messaging.onTokenRefresh.listen(_upload);
      _foregroundSub ??=
          FirebaseMessaging.onMessage.listen((m) => _onForeground(m.data));

      final token = await messaging.getToken();
      if (token != null) await _upload(token);
    } catch (e) {
      if (kDebugMode) debugPrint('push register failed: $e');
    }
  }

  Future<void> _upload(String token) async {
    final api = _api;
    if (api == null) return;
    try {
      await api.post(ApiConstants.devices, body: {
        'token': token,
        'platform': Platform.isIOS ? 'ios' : 'android',
      });
      _token = token;
      active.value = true;
    } catch (e) {
      if (kDebugMode) debugPrint('device registration failed: $e');
    }
  }

  /// Before the session is discarded — on sign-out, and when the server says
  /// the token is dead. Two layers, because a phone that changes hands must
  /// stop getting the previous account's notifications even offline:
  /// the backend row is deleted, AND the token itself is deleted on-device,
  /// so a DELETE that never reached the server still points at nothing.
  Future<void> unregister() async {
    if (!available) return;
    await _refreshSub?.cancel();
    await _foregroundSub?.cancel();
    _refreshSub = null;
    _foregroundSub = null;
    active.value = false;
    // The previous account's tray entries and anything queued from a tap are
    // theirs, not the next account's.
    _pendingOpen = null;
    _answerOnRing = null;
    openThreadId = null;
    await CallNotificationService.instance.cancelAll();

    final token = _token;
    final api = _api;
    _token = null;
    _api = null;
    if (token != null && api != null) {
      try {
        await api
            .delete(ApiConstants.device(token))
            .timeout(const Duration(seconds: 5));
      } catch (_) {}
    }
    try {
      await FirebaseMessaging.instance
          .deleteToken()
          .timeout(const Duration(seconds: 5));
    } catch (_) {}
  }

  // ── Display ────────────────────────────────────────────────────────────

  /// Shown while the app is open. Calls and ring-clears are the socket's job
  /// in the foreground, and a message for the open thread is already on
  /// screen.
  void _onForeground(Map<String, dynamic> data) {
    switch (data['type']) {
      case 'call':
        return;
      case 'chat_message':
        if (data['threadId'] == openThreadId) return;
      case 'coins_granted':
      case 'coins_deducted':
        // The balance on screen is stale the moment an admin moves coins.
        if (Get.isRegistered<WalletController>()) Get.find<WalletController>().load();
    }
    display(data);
  }

  /// The one place a push becomes a notification — both isolates use it.
  static Future<void> display(Map<String, dynamic> data) async {
    final notifications = CallNotificationService.instance;
    final type = data['type']?.toString();

    switch (type) {
      case 'call':
        final expiresAt = int.tryParse('${data['expiresAt']}');
        final left = expiresAt == null
            ? AppConfig.ringTimeout
            : Duration(
                milliseconds: expiresAt - DateTime.now().millisecondsSinceEpoch);
        // Delivered after the ring already timed out: the call is gone.
        if (left <= Duration.zero) return;
        await notifications.showIncoming(
          callerName: '${data['callerName'] ?? 'Someone'}',
          isVideo: data['callType'] == 'video',
          callId: data['callId']?.toString(),
          timeout: left,
        );
        return;
      case 'call_ended':
        await notifications.cancel();
        return;
      case null:
        return;
    }

    final title = data['title']?.toString();
    final body = data['body']?.toString();
    if (title == null || body == null) return;
    await notifications.showMessage(
      title: title,
      body: body,
      groupKey: groupKeyFor(data),
      data: data,
      replyable: type == 'chat_message',
    );
  }

  /// What a newer notification replaces: one per chat thread, one per
  /// creator's posts, one per withdrawal — never one per message.
  @visibleForTesting
  static String groupKeyFor(Map<String, dynamic> data) {
    switch (data['type']) {
      case 'chat_message':
        return 'chat:${data['threadId']}';
      case 'new_content':
        return 'content:${data['creatorId']}';
      case 'withdrawal_update':
        return 'withdrawal:${data['withdrawalId']}';
      case 'subscription_expiring':
        return 'subscription:${data['subscriptionId']}';
      case 'coins_granted':
      case 'coins_deducted':
        return 'coins';
      default:
        return '${data['type']}';
    }
  }

  /// Opening a thread clears its notification.
  void threadOpened(String threadId) {
    openThreadId = threadId;
    CallNotificationService.instance
        .cancelMessage(groupKeyFor({'type': 'chat_message', 'threadId': threadId}));
  }

  void threadClosed(String threadId) {
    if (openThreadId == threadId) openThreadId = null;
  }

  // ── Buttons ────────────────────────────────────────────────────────────

  void _onAction(String action, Map<String, dynamic> data, String? input) {
    final callId = data['callId']?.toString();
    final calls =
        Get.isRegistered<CallController>() ? Get.find<CallController>() : null;

    switch (action) {
      case CallNotificationService.actionAnswer:
        if (callId == null) return;
        // Ringing on screen already: pick up now. Otherwise the ring is on
        // its way over the socket, and [takeAnswer] picks it up on arrival.
        if (calls?.isRingingFor(callId) ?? false) {
          calls!.acceptCall();
        } else {
          _answerOnRing = callId;
        }
        return;
      case CallNotificationService.actionDecline:
        // With the call screen up, decline through it so it closes too.
        if (callId != null && (calls?.isRingingFor(callId) ?? false)) {
          calls!.declineCall();
          return;
        }
    }
    NotificationActions.run(action, data, input);
  }

  /// Asked by [CallController] on every ring: was this one already answered
  /// from its notification?
  bool takeAnswer(String callId) {
    if (_answerOnRing != callId) return false;
    _answerOnRing = null;
    return true;
  }

  // ── Deep links ─────────────────────────────────────────────────────────

  void _openOrQueue(Map<String, dynamic> data) {
    if (Get.isRegistered<HomeShellController>()) {
      _open(data);
    } else {
      // Signed-out or still on the splash: the shell opens it once it exists.
      _pendingOpen = data;
    }
  }

  /// Called by the home shell once it's on screen.
  void consumePendingOpen() {
    final data = _pendingOpen;
    _pendingOpen = null;
    if (data != null) _open(data);
  }

  void _open(Map<String, dynamic> data) {
    final shell = Get.find<HomeShellController>();
    switch (data['type']) {
      case 'chat_message':
        final threadId = data['threadId']?.toString();
        if (threadId == null) return;
        shell.go(HomeTab.chat);
        if (openThreadId == threadId) return;
        Get.to(() => ChatThreadView(
              threadId: threadId,
              peerId: '${data['senderId'] ?? ''}',
              peerName: '${data['senderName'] ?? ''}',
              // Mirrors ChatInboxView, which also opens threads at 0 — see
              // its chatRateResolver. Fix both together if that changes.
              chatRatePerMinute: 0,
            ));
        return;
      case 'new_subscriber':
        Get.to(() => const SubscribersView());
        return;
      case 'subscription_expiring':
        Get.to(() => const SubscriptionsView());
        return;
      case 'withdrawal_update':
        shell.go(HomeTab.earnings);
        return;
      case 'new_content':
        shell.go(HomeTab.feed);
        return;
      case 'coins_granted':
      case 'coins_deducted':
        // Users see coins in Wallet; creators have no Wallet tab, so Earnings.
        shell.go(shell.tabs.contains(HomeTab.wallet) ? HomeTab.wallet : HomeTab.earnings);
        return;
      // 'call': opening the app is the whole action — the server re-delivers
      // the ring over the socket the moment it connects, and CallView takes it
      // from there.
    }
  }
}
