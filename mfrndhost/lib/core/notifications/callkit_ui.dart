import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_callkit_incoming/entities/entities.dart';
import 'package:flutter_callkit_incoming/flutter_callkit_incoming.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../constants/app_branding.dart';

/// The native incoming-call screen (flutter_callkit_incoming): a full-screen
/// call UI over the lock screen on Android, CallKit on iOS. It replaces the
/// full-screen local notification an incoming call used to be.
///
/// Used from the running app (a ring that arrives over the socket while the
/// app is backgrounded) AND from the FCM background isolate (a `call` push
/// while the app is killed), so it holds no app state. Every call is wrapped:
/// a missing plugin (widget tests) or a native error must never break the
/// call flow it decorates.
class CallKitUi {
  CallKitUi._();

  /// The plugin's own method channel. Its Dart `activeCalls()` maps each row
  /// into [CallKitParams] and drops iOS's `accepted` flag, which is the one bit
  /// this app needs — so it is read raw.
  static const _channel = MethodChannel('flutter_callkit_incoming');

  /// A ringing call ended by the APP (caller hung up, answered in-app, ring
  /// cleared) is reported by the plugin as ACTION_CALL_DECLINE — the same
  /// event as the person tapping Decline. Before ending one, the app records
  /// its id here (and in preferences, for the background isolate), and the
  /// decline handlers skip it rather than declining a call on the server.
  static final Set<String> _endedByApp = {};
  static const _kSuppressDecline = 'callkit.suppressDecline';

  static bool takeEndedByApp(String callKitId) => _endedByApp.remove(callKitId);

  /// Background-isolate counterpart of [takeEndedByApp].
  static Future<bool> takeEndedByAppPersisted(String callKitId) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.reload();
      if (prefs.getString(_kSuppressDecline) != callKitId) return false;
      await prefs.remove(_kSuppressDecline);
      return true;
    } catch (_) {
      return false;
    }
  }

  /// Shows the ringing screen. Returns false when it was not shown: this call
  /// is already ringing, or [ringsFor] has already run out (a push that sat
  /// in a queue must not ring for a call that no longer exists).
  static Future<bool> showIncoming({
    required String callId,
    required String callerName,
    required bool isVideo,
    required Duration ringsFor,
  }) async {
    if (ringsFor < const Duration(milliseconds: 1500)) return false;
    final id = callKitId(callId);
    try {
      if (await isActive(id)) return false;
      await FlutterCallkitIncoming.showCallkitIncoming(CallKitParams(
        id: id,
        nameCaller: callerName,
        appName: AppBranding.appName,
        handle: isVideo ? 'Video call' : 'Audio call',
        type: isVideo ? 1 : 0,
        duration: ringsFor.inMilliseconds,
        // The server's `call_ended` push draws the missed-call notification;
        // the plugin's own local timeout notification would double it.
        missedCallNotification:
            const NotificationParams(showNotification: false),
        callingNotification: const NotificationParams(
          showNotification: true,
          subtitle: 'Call in progress',
          callbackText: 'Hang up',
        ),
        // Read back on Accept / Decline — possibly by a process that has
        // nothing else about this call.
        extra: <String, dynamic>{
          'callId': callId,
          'callerName': callerName,
          'callType': isVideo ? 'video' : 'audio',
        },
        android: const AndroidParams(
          isCustomNotification: true,
          isShowLogo: false,
          ringtonePath: 'system_ringtone_default',
          backgroundColor: '#FF4E88',
          actionColor: '#4CAF50',
          textColor: '#ffffff',
          incomingCallNotificationChannelName: 'Incoming calls',
          missedCallNotificationChannelName: 'Missed calls',
          isShowCallID: false,
          isShowFullLockedScreen: true,
          isImportant: true,
          textAccept: 'Accept',
          textDecline: 'Decline',
        ),
        ios: const IOSParams(
          handleType: 'generic',
          supportsVideo: true,
          maximumCallGroups: 1,
          maximumCallsPerCallGroup: 1,
          supportsDTMF: false,
          supportsHolding: false,
          supportsGrouping: false,
          supportsUngrouping: false,
          includesCallsInRecents: false,
          ringtonePath: 'system_ringtone_default',
        ),
      ));
      return true;
    } catch (e) {
      if (kDebugMode) debugPrint('callkit show failed: $e');
      return false;
    }
  }

  /// Takes the call screen down without it counting as the person declining.
  static Future<void> dismiss(String callId) async {
    final id = callKitId(callId);
    try {
      if (!await isActive(id)) return;
      _endedByApp.add(id);
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kSuppressDecline, id);
      await FlutterCallkitIncoming.endCall(id);
    } catch (e) {
      if (kDebugMode) debugPrint('callkit end failed: $e');
    }
  }

  /// Android: silences the ringing screen without ending the call — for when
  /// the person opens the app and the in-app ring screen takes over. The call
  /// is ended properly ([dismiss]) when it finishes.
  static Future<void> hideRinging(String callId) async {
    if (defaultTargetPlatform != TargetPlatform.android) return;
    try {
      await FlutterCallkitIncoming.hideCallkitIncoming(
        CallKitParams(id: callKitId(callId)),
      );
    } catch (_) {}
  }

  /// A call answered through the native screen is live: iOS shows it as a
  /// call in progress, Android swaps the ringing UI for its ongoing one.
  static Future<void> markConnected(String callId) async {
    try {
      await FlutterCallkitIncoming.setCallConnected(callKitId(callId));
    } catch (_) {}
  }

  static Future<void> endAll() async {
    try {
      await FlutterCallkitIncoming.endAllCalls();
    } catch (_) {}
  }

  /// Raw active-call rows: `{id, isAccepted, accepted?, extra, ...}`.
  static Future<List<Map<String, dynamic>>> activeCalls() async {
    try {
      final result = await _channel.invokeMethod<dynamic>('activeCalls');
      if (result is! List) return const [];
      return result
          .whereType<Map>()
          .map((m) => m.map((k, v) => MapEntry(k.toString(), v)))
          .toList();
    } catch (_) {
      return const [];
    }
  }

  static Future<bool> isActive(String callKitId) async =>
      (await activeCalls()).any((c) => c['id'] == callKitId);

  /// The call this phone already answered on its native screen, if any —
  /// what a cold start launched by Accept has to pick up.
  static Future<String?> acceptedCallId() async {
    for (final call in await activeCalls()) {
      final accepted = call['isAccepted'] == true || call['accepted'] == true;
      final extra = call['extra'];
      if (accepted && extra is Map && extra['callId'] != null) {
        return extra['callId'].toString();
      }
    }
    return null;
  }

  /// CallKit requires a UUID and a Mongo ObjectId is not one: the 24-hex id,
  /// zero-padded to 32 hex digits. Deterministic, so every isolate (and, for
  /// a future iOS VoIP push, the server) derives the same id.
  static String callKitId(String callId) {
    final hex = callId.toLowerCase().padRight(32, '0');
    if (hex.length != 32 || !RegExp(r'^[0-9a-f]{32}$').hasMatch(hex)) {
      return callId;
    }
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }
}
