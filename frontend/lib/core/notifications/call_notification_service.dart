import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

/// Shows a high-priority, full-screen-intent notification for an incoming call
/// so the user is alerted even when the app isn't in the foreground. Tapping it
/// simply brings the app forward, where the in-app [CallView] is already
/// showing the accept/decline UI.
class CallNotificationService {
  CallNotificationService._();
  static final CallNotificationService instance = CallNotificationService._();

  final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();

  static const _incomingId = 8801;
  static const _channelId = 'incoming_calls';

  bool _ready = false;

  Future<void> init() async {
    if (_ready) return;
    const android = AndroidInitializationSettings('@mipmap/ic_launcher');
    const ios = DarwinInitializationSettings(
      requestAlertPermission: true,
      requestBadgePermission: false,
      requestSoundPermission: true,
    );
    await _plugin.initialize(
      settings: const InitializationSettings(android: android, iOS: ios),
    );

    // Dedicated high-importance channel with a ringtone-style sound.
    const channel = AndroidNotificationChannel(
      _channelId,
      'Incoming Calls',
      description: 'Notifications for incoming audio and video calls',
      importance: Importance.max,
      playSound: true,
    );
    await _plugin
        .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>()
        ?.createNotificationChannel(channel);

    // Runtime permission (Android 13+ / iOS).
    await _plugin
        .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>()
        ?.requestNotificationsPermission();

    _ready = true;
  }

  Future<void> showIncoming({
    required String callerName,
    required bool isVideo,
  }) async {
    try {
      await init();
      final details = NotificationDetails(
        android: AndroidNotificationDetails(
          _channelId,
          'Incoming Calls',
          channelDescription: 'Incoming audio and video calls',
          importance: Importance.max,
          priority: Priority.max,
          category: AndroidNotificationCategory.call,
          fullScreenIntent: true,
          ongoing: true,
          autoCancel: false,
          ticker: 'Incoming call',
        ),
        iOS: const DarwinNotificationDetails(
          presentAlert: true,
          presentSound: true,
          interruptionLevel: InterruptionLevel.timeSensitive,
        ),
      );
      await _plugin.show(
        id: _incomingId,
        title: isVideo ? 'Incoming video call' : 'Incoming audio call',
        body: callerName,
        notificationDetails: details,
      );
    } catch (e) {
      if (kDebugMode) debugPrint('notification error: $e');
    }
  }

  Future<void> cancel() async {
    try {
      await _plugin.cancel(id: _incomingId);
    } catch (_) {}
  }
}
