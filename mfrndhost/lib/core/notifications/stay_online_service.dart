import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';

import '../constants/app_branding.dart';

/// Keeps a creator's app running in the background while any of audio,
/// video or chat is switched on — Android only.
///
/// With a switch on the creator counts as online, so the app must not be
/// frozen or killed by the OS the moment it leaves the screen. A foreground
/// service (the "You're online" notification) keeps the process, and with it
/// the signaling socket, alive while backgrounded. If the creator swipes the
/// app away or the OS kills it anyway, calls still ring: the server sends a
/// high-priority push and the native call screen (CallKitUi) answers it. So
/// this is the fast path, not the only one.
///
/// iOS has no equivalent and needs none: PushKit wakes a killed app for every
/// call (see AppDelegate.swift).
///
/// Every method swallows its own errors: a service that fails to start must
/// never break the availability toggle that asked for it.
class StayOnlineService {
  StayOnlineService._();

  static bool _initialized = false;
  static bool _askedBatteryExemption = false;

  static bool get _supported => !kIsWeb && Platform.isAndroid;

  static void _init() {
    if (_initialized) return;
    FlutterForegroundTask.init(
      androidNotificationOptions: AndroidNotificationOptions(
        channelId: 'stay_online',
        channelName: 'Online status',
        channelDescription:
            'Shown while you are online for calls and chat, so incoming calls can reach you.',
        onlyAlertOnce: true,
      ),
      iosNotificationOptions: const IOSNotificationOptions(
        showNotification: false,
      ),
      foregroundTaskOptions: ForegroundTaskOptions(
        // Nothing to do on a timer — the service exists to keep the process
        // alive, and the socket lives in the main isolate.
        eventAction: ForegroundTaskEventAction.nothing(),
        // A rebooted phone is reachable by push anyway; no service until the
        // app is opened again.
        autoRunOnBoot: false,
        autoRunOnMyPackageReplaced: true,
        allowWakeLock: true,
        allowWifiLock: true,
      ),
    );
    _initialized = true;
  }

  /// Starts or stops the service to match the creator's switches. Safe to call
  /// on every profile read.
  static Future<void> sync({required bool online}) async {
    if (!_supported) return;
    try {
      _init();
      final running = await FlutterForegroundTask.isRunningService;
      if (online && !running) {
        await _ensureBatteryExemption();
        await FlutterForegroundTask.startService(
          serviceId: 4711,
          serviceTypes: [ForegroundServiceTypes.specialUse],
          notificationTitle: "You're online",
          notificationText:
              '${AppBranding.appName} is ready to receive your calls and chats.',
          callback: _startCallback,
        );
      } else if (!online && running) {
        await FlutterForegroundTask.stopService();
      }
    } catch (e) {
      if (kDebugMode) debugPrint('stay-online service sync failed: $e');
    }
  }

  /// Sign-out: the next account on this phone starts from nothing.
  static Future<void> stop() => sync(online: false);

  /// Android's battery optimisation throttles a background app's network and
  /// can delay even high-priority pushes. Asked once per launch, only when the
  /// creator goes online, and only if not already exempt.
  static Future<void> _ensureBatteryExemption() async {
    if (_askedBatteryExemption) return;
    _askedBatteryExemption = true;
    if (await FlutterForegroundTask.isIgnoringBatteryOptimizations) return;
    await FlutterForegroundTask.requestIgnoreBatteryOptimization();
  }
}

@pragma('vm:entry-point')
void _startCallback() {
  FlutterForegroundTask.setTaskHandler(_StayOnlineTaskHandler());
}

/// The service's own isolate has no work: the process staying alive is the
/// whole job.
class _StayOnlineTaskHandler extends TaskHandler {
  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {}

  @override
  void onRepeatEvent(DateTime timestamp) {}

  @override
  Future<void> onDestroy(DateTime timestamp, bool isTimeout) async {}
}
