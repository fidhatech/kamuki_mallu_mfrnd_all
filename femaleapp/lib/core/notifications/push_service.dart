import 'dart:async';
import 'dart:io' show Platform;
import 'dart:ui' show DartPluginRegistrant;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_callkit_incoming/entities/entities.dart';
import 'package:flutter_callkit_incoming/flutter_callkit_incoming.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart'
    show NotificationResponse;
import 'package:get/get.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../controllers/call_controller.dart';
import '../../controllers/home_shell_controller.dart';
import '../../controllers/notifications_controller.dart';
import '../../controllers/provider_console_controller.dart';
import '../../views/call/call_history_view.dart';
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
import 'callkit_ui.dart';
import '../../controllers/wallet_controller.dart';

/// FCM's background entry point. Must be a top-level function — the plugin
/// starts it in its own isolate, with none of the app's state.
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp();
  await CallNotificationService.instance.init(requestPermission: false);
  if (message.data['type'] == 'call') {
    // This process may have been started by this very push, with no app UI
    // to hear the call screen's buttons. Register the handler that runs when
    // nobody else is listening, so Decline still reaches the server.
    try {
      await FlutterCallkitIncoming.onBackgroundMessage(callkitBackgroundHandler);
    } catch (_) {}
  }
  await PushService.display(message.data);
}

/// The native call screen's buttons when no app UI is running (the app was
/// killed and woken only by the `call` push). Accept needs nothing here — the
/// plugin opens the app, which picks the call up (see [PushService.init]).
@pragma('vm:entry-point')
Future<void> callkitBackgroundHandler(CallEvent event) async {
  WidgetsFlutterBinding.ensureInitialized();
  DartPluginRegistrant.ensureInitialized();
  if (event is! CallEventActionCallDecline) return;
  final params = event.callKitParams;
  // The app ending a stale ring itself surfaces as a "decline" too.
  if (await CallKitUi.takeEndedByAppPersisted(params.id)) return;
  final callId = params.extra?['callId']?.toString();
  if (callId == null) return;
  await NotificationActions.run(
      CallNotificationService.actionDecline, {'callId': callId}, null);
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
  StreamSubscription<CallEvent?>? _callkitSub;
  Map<String, dynamic>? _pendingOpen;

  /// A call the user tapped Answer on before its ring reached the socket.
  String? _answerOnRing;

  /// iOS PushKit token registered for this account (platform `ios_voip`) —
  /// what rings this iPhone while the app is killed.
  String? _voipToken;

  static const _kFullScreenAsked = 'callkit.fullScreenIntentAsked';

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
    // The native call screen's buttons while the app is running.
    _callkitSub ??= FlutterCallkitIncoming.onEvent.listen(
      _onCallKitEvent,
      onError: (Object e) => debugPrint('callkit event error: \$e'),
    );
    // Cold-started by Accept on the native call screen: the Accept event fired
    // before this engine existed, but the plugin remembers the answered call.
    // The ring reaches the fresh socket moments later and is picked up then.
    _answerOnRing ??= await CallKitUi.acceptedCallId();
    // The app was cold-started by tapping one of our notifications.
    final launch = await CallNotificationService.instance.launchPayload();
    if (launch != null && launch['_action'] == null) _pendingOpen = launch;
  }

  /// Asks for notification permission as soon as the app is first opened —
  /// before sign-in, so a creator's first call can already ring. The OS only
  /// prompts once; every later launch is a silent no-op.
  ///
  /// Only ever with the app on screen. A launch caused by an incoming call
  /// (a VoIP push on iOS, the FCM push on Android) runs in the background,
  /// and a prompt nobody can see must not hold up the call — so in that case
  /// it waits for the app to come forward.
  void requestLaunchPermissions() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
        CallNotificationService.instance.init();
        return;
      }
      late final AppLifecycleListener listener;
      listener = AppLifecycleListener(onResume: () {
        listener.dispose();
        CallNotificationService.instance.init();
      });
    });
  }

  /// On every sign-in and every app start with a restored session. Tokens
  /// rotate, so this also follows `onTokenRefresh` until [unregister].
  Future<void> register(ApiClient api, {required bool isCreator}) async {
    _api = api;
    // Independent of Firebase: an iPhone is rung by PushKit, not FCM.
    if (Platform.isIOS) await _registerVoip();
    if (isCreator) await _ensureFullScreenCalls();
    if (!available) return;
    try {
      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        active.value = false;
        return;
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

  /// iOS: the PushKit token (AppDelegate.swift) to the backend, which rings
  /// this iPhone with a VoIP push — the only push iOS wakes a killed app for.
  /// The token can arrive after sign-in; [_onCallKitEvent] retries then.
  Future<void> _registerVoip() async {
    final api = _api;
    if (api == null) return;
    try {
      final token = await FlutterCallkitIncoming.getDevicePushTokenVoIP();
      if (token == null || token.isEmpty || token == _voipToken) return;
      await api.post(ApiConstants.devices,
          body: {'token': token, 'platform': 'ios_voip'});
      _voipToken = token;
    } catch (e) {
      if (kDebugMode) debugPrint('voip registration failed: $e');
    }
  }

  /// Android 14+ only lets a calling app light up a locked phone with a
  /// full-screen call after the person allows it in system settings; until
  /// then an incoming call is only a heads-up banner. Creators are the ones
  /// who receive calls, so they are asked — once per install, with a reason
  /// first, rather than being thrown into Settings on every launch.
  Future<void> _ensureFullScreenCalls() async {
    if (!Platform.isAndroid) return;
    try {
      if (await FlutterCallkitIncoming.canUseFullScreenIntent()) return;
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getBool(_kFullScreenAsked) ?? false) return;
      await prefs.setBool(_kFullScreenAsked, true);
      if (WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
        return;
      }
      final allow = await Get.dialog<bool>(
        AlertDialog(
          title: const Text('Show incoming calls'),
          content: const Text(
            'Allow full-screen notifications so calls from your fans ring on '
            'your lock screen, even when the app is closed.',
          ),
          actions: [
            TextButton(
              onPressed: () => Get.back(result: false),
              child: const Text('Not now'),
            ),
            TextButton(
              onPressed: () => Get.back(result: true),
              child: const Text('Allow'),
            ),
          ],
        ),
      );
      if (allow == true) await FlutterCallkitIncoming.requestFullIntentPermission();
    } catch (e) {
      if (kDebugMode) debugPrint('full-screen intent check failed: $e');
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
    // PushKit has no on-device token deletion, so the backend row is the only
    // thing that stops this iPhone ringing for the signed-out account.
    final voipToken = _voipToken;
    final voipApi = _api;
    _voipToken = null;
    if (voipToken != null && voipApi != null) {
      try {
        await voipApi
            .delete(ApiConstants.device(voipToken))
            .timeout(const Duration(seconds: 5));
      } catch (_) {}
    }
    if (!available) {
      _api = null;
      await CallKitUi.endAll();
      return;
    }
    await _refreshSub?.cancel();
    await _foregroundSub?.cancel();
    _refreshSub = null;
    _foregroundSub = null;
    active.value = false;
    // The previous account's tray entries and anything queued from a tap are
    // theirs, not the next account's — and nothing of theirs may keep ringing.
    _pendingOpen = null;
    _answerOnRing = null;
    openThreadId = null;
    await CallNotificationService.instance.cancelAll();
    await CallKitUi.endAll();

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
    // Everything but chat and rings also lands in Profile → Notifications.
    if (Get.isRegistered<NotificationsController>()) {
      Get.find<NotificationsController>().refreshUnread();
    }
    switch (data['type']) {
      case 'call':
        return;
      case 'call_ended':
        // The socket already put the in-app ring screen away; only a native
        // call screen left over from the background needs clearing.
        final callId = data['callId']?.toString();
        if (callId != null) CallKitUi.dismiss(callId);
        return;
      case 'chat_message':
        if (data['threadId'] == openThreadId) return;
      case 'availability_off':
        // The socket's `availability:changed` already told an open console;
        // this covers one that was not listening.
        if (Get.isRegistered<ProviderConsoleController>()) {
          Get.find<ProviderConsoleController>().load();
        }
      case 'coins_granted':
      case 'coins_deducted':
      case 'payment_update':
        // The balance on screen is stale the moment coins move.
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
        final callId = data['callId']?.toString();
        if (callId == null) return;
        // The native full-screen call UI (flutter_callkit_incoming). It will
        // not ring for a push delivered after the ring already timed out.
        await CallKitUi.showIncoming(
          callId: callId,
          callerName: '${data['callerName'] ?? 'Someone'}',
          isVideo: data['callType'] == 'video',
          ringsFor: left,
        );
        return;
      case 'call_ended':
        final callId = data['callId']?.toString();
        if (callId == null) return;
        // "answered" is sent to every phone of the creator's — including the
        // one that answered, whose native screen is now the live call.
        if (data['reason'] == 'answered' &&
            await CallKitUi.acceptedCallId() == callId) {
          return;
        }
        await CallKitUi.dismiss(callId);
        // Only an unanswered ring carries a title: show who was missed.
        if (data['title'] == null) return;
        break;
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
      case 'call_ended':
        return 'missed_call:${data['callId']}';
      case 'payment_update':
        return 'payment:${data['orderId']}';
      case 'availability_off':
        return 'availability';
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

  /// Reply / Mark as read on a chat notification. (Calls ring on the native
  /// call screen, whose buttons arrive through [_onCallKitEvent].)
  void _onAction(String action, Map<String, dynamic> data, String? input) =>
      NotificationActions.run(action, data, input);

  Future<void> _onCallKitEvent(CallEvent? event) async {
    final calls =
        Get.isRegistered<CallController>() ? Get.find<CallController>() : null;
    switch (event) {
      case CallEventActionDidUpdateDevicePushTokenVoip():
        // PushKit issued or rotated the token after sign-in.
        await _registerVoip();
      case CallEventActionCallAccept(:final callKitParams):
        final callId = callKitParams.extra?['callId']?.toString();
        if (callId == null) return;
        // Ringing in the app already: pick up now. Otherwise the ring is on
        // its way over the socket, and [takeAnswer] picks it up on arrival.
        if (calls?.isRingingFor(callId) ?? false) {
          calls!.acceptCall(viaCallKit: true);
        } else {
          _answerOnRing = callId;
        }
      case CallEventActionCallDecline(:final callKitParams):
        if (CallKitUi.takeEndedByApp(callKitParams.id)) return;
        final callId = callKitParams.extra?['callId']?.toString();
        if (callId == null) return;
        if (calls?.isRingingFor(callId) ?? false) {
          calls!.declineCall();
        } else {
          await NotificationActions.run(
              CallNotificationService.actionDecline, {'callId': callId}, null);
        }
      case CallEventActionCallEnded(:final callKitParams):
        if (CallKitUi.takeEndedByApp(callKitParams.id)) return;
        final callId = callKitParams.extra?['callId']?.toString();
        if (callId != null) calls?.endedFromCallKit(callId);
      default:
        break;
    }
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

  /// Opens what a notification is about — the same place for a tapped push
  /// and a tapped row in Profile → Notifications.
  void openNotification(Map<String, dynamic> data) {
    if (Get.isRegistered<HomeShellController>()) _open(data);
  }

  /// Switches the shell to [tab]. A tab lives UNDER every pushed screen, so
  /// those are popped first — otherwise the switch happens out of sight.
  void _goToTab(HomeShellController shell, HomeTab tab) {
    Get.until((route) => route.isFirst);
    shell.go(tab);
  }

  void _open(Map<String, dynamic> data) {
    final shell = Get.find<HomeShellController>();
    switch (data['type']) {
      case 'chat_message':
        final threadId = data['threadId']?.toString();
        if (threadId == null) return;
        _goToTab(shell, HomeTab.chat);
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
        _goToTab(shell, HomeTab.earnings);
        return;
      case 'call_ended':
        Get.to(() => const CallHistoryView());
        return;
      case 'availability_off':
        // The Studio holds the switches to turn back on.
        _goToTab(shell,
            shell.tabs.contains(HomeTab.studio) ? HomeTab.studio : HomeTab.profile);
        return;
      case 'new_content':
        _goToTab(shell, HomeTab.feed);
        return;
      case 'coins_granted':
      case 'coins_deducted':
      case 'payment_update':
        // Users see coins in Wallet; creators have no Wallet tab, so Earnings.
        _goToTab(shell,
            shell.tabs.contains(HomeTab.wallet) ? HomeTab.wallet : HomeTab.earnings);
        return;
      // 'call': opening the app is the whole action — the server re-delivers
      // the ring over the socket the moment it connects, and CallView takes it
      // from there.
    }
  }
}
