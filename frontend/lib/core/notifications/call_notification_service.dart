import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import 'push_service.dart' show notificationActionBackground;

/// The app's single local-notification owner.
///
/// Every push is data-only, so *everything* in the tray is drawn here: the
/// full-screen incoming-call notification, and the ordinary ones for chat,
/// subscriptions, withdrawals and new posts. One plugin, one tap callback —
/// which is also why deep-linking goes through [onTap] rather than FCM's own
/// `onMessageOpenedApp` (that only fires for FCM's auto-displayed messages,
/// which this app never sends).
///
/// Safe to use from the FCM background isolate: [init] with
/// `requestPermission: false` touches no Activity.
class CallNotificationService {
  CallNotificationService._();
  static final CallNotificationService instance = CallNotificationService._();

  final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();

  static const _incomingId = 8801;
  static const _messagesChannelId = 'messages';

  /// Called with the tapped notification's data (the push payload). Set by
  /// PushService in the main isolate; never called in the background one.
  void Function(Map<String, dynamic> data)? onTap;

  /// A button on a notification — Answer, Decline, Reply (with the typed
  /// [input]) or Mark as read — while the app is alive. With the app killed,
  /// [notificationActionBackground] handles the same buttons instead.
  void Function(String actionId, Map<String, dynamic> data, String? input)?
      onAction;

  // Action ids, shared with PushService. `decline` is no longer a button —
  // incoming calls ring on the native call screen (CallKitUi) — but it is still
  // the action NotificationActions runs when that screen's Decline is tapped.
  static const actionDecline = 'decline';
  static const actionReply = 'reply';
  static const actionMarkRead = 'mark_read';

  bool _ready = false;

  Future<void> init({bool requestPermission = true}) async {
    if (!_ready) {
      // Status-bar icons render as a silhouette, so the full-colour launcher icon became a
      // white square; the monochrome layer is the mark itself.
      const android = AndroidInitializationSettings('@drawable/ic_launcher_monochrome');
      const ios = DarwinInitializationSettings(
        requestAlertPermission: true,
        requestBadgePermission: false,
        requestSoundPermission: true,
      );
      await _plugin.initialize(
        settings: const InitializationSettings(android: android, iOS: ios),
        onDidReceiveNotificationResponse: _dispatch,
        onDidReceiveBackgroundNotificationResponse:
            notificationActionBackground,
      );

      final androidPlugin = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      // Incoming calls moved to the native call screen, which owns its own
      // channel. Android keeps a channel until the app deletes it, and an
      // "Incoming Calls" switch in system settings that does nothing is worse
      // than none.
      await androidPlugin?.deleteNotificationChannel(channelId: 'incoming_calls');
      await androidPlugin?.createNotificationChannel(
        const AndroidNotificationChannel(
          _messagesChannelId,
          'Messages and updates',
          description:
              'Chat messages, subscribers, subscriptions, withdrawals and new posts',
          importance: Importance.high,
        ),
      );
      _ready = true;
    }

    if (requestPermission) {
      // Runtime permission (Android 13+ / iOS). The OS shows its prompt once;
      // after that these return the stored answer without asking again.
      try {
        await _plugin
            .resolvePlatformSpecificImplementation<
                AndroidFlutterLocalNotificationsPlugin>()
            ?.requestNotificationsPermission();
        await _plugin
            .resolvePlatformSpecificImplementation<
                IOSFlutterLocalNotificationsPlugin>()
            ?.requestPermissions(alert: true, badge: true, sound: true);
      } catch (_) {}
    }
  }

  /// The payload of the notification that cold-started the app, if any, with
  /// the button that did it (if one did) under `_action`.
  Future<Map<String, dynamic>?> launchPayload() async {
    try {
      final details = await _plugin.getNotificationAppLaunchDetails();
      if (details?.didNotificationLaunchApp != true) return null;
      final response = details?.notificationResponse;
      final data = decode(response?.payload);
      if (data != null && response?.actionId != null) {
        data['_action'] = response!.actionId;
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  /// A chat message, subscription, withdrawal or post notification.
  /// [groupKey] identifies what a newer notification should REPLACE — one
  /// entry per chat thread, not one per message.
  Future<void> showMessage({
    required String title,
    required String body,
    required String groupKey,
    required Map<String, dynamic> data,
    bool replyable = false,
  }) async {
    try {
      await init(requestPermission: false);
      await _plugin.show(
        id: idFor(groupKey),
        title: title,
        body: body,
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            _messagesChannelId,
            'Messages and updates',
            importance: Importance.high,
            priority: Priority.high,
            category: AndroidNotificationCategory.message,
            actions: replyable
                ? const [
                    AndroidNotificationAction(
                      actionReply,
                      'Reply',
                      inputs: [AndroidNotificationActionInput(label: 'Reply')],
                    ),
                    AndroidNotificationAction(actionMarkRead, 'Mark as read'),
                  ]
                : null,
          ),
          iOS: const DarwinNotificationDetails(
              presentAlert: true, presentSound: true),
        ),
        payload: jsonEncode(data),
      );
    } catch (e) {
      if (kDebugMode) debugPrint('notification error: $e');
    }
  }

  /// Everything this app has in the tray — on sign-out, so the next account
  /// never sees (or replies to) the previous one's messages.
  Future<void> cancelAll() async {
    try {
      await _plugin.cancelAll();
    } catch (_) {}
  }

  Future<void> cancelMessage(String groupKey) async {
    try {
      await _plugin.cancel(id: idFor(groupKey));
    } catch (_) {}
  }

  /// A stable, positive 31-bit id for a group key that never collides with
  /// the incoming-call id. `String.hashCode` is not stable across isolates or
  /// runs, and the background isolate must replace what the main one drew.
  @visibleForTesting
  static int idFor(String key) {
    var h = 0x811c9dc5;
    for (final unit in utf8.encode(key)) {
      h = ((h ^ unit) * 0x01000193) & 0x7fffffff;
    }
    return h == _incomingId ? h + 1 : h;
  }

  void _dispatch(NotificationResponse response) {
    final data = decode(response.payload);
    if (data == null) return;
    final action = response.actionId;
    if (action == null || action.isEmpty) {
      onTap?.call(data);
    } else {
      onAction?.call(action, data, response.input);
    }
  }

  static Map<String, dynamic>? decode(String? payload) {
    if (payload == null || payload.isEmpty) return null;
    try {
      final decoded = jsonDecode(payload);
      return decoded is Map<String, dynamic> ? decoded : null;
    } catch (_) {
      return null;
    }
  }
}
