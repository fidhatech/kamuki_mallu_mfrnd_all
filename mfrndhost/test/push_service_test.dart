import 'package:fidha_dating_app/core/notifications/call_notification_service.dart';
import 'package:fidha_dating_app/core/notifications/push_service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('push notification grouping', () {
    test('a chat thread has one tray entry, whichever message arrives', () {
      final a = PushService.groupKeyFor(
          {'type': 'chat_message', 'threadId': 't1', 'messageId': 'm1'});
      final b = PushService.groupKeyFor(
          {'type': 'chat_message', 'threadId': 't1', 'messageId': 'm2'});
      final other = PushService.groupKeyFor(
          {'type': 'chat_message', 'threadId': 't2', 'messageId': 'm1'});
      expect(a, b);
      expect(a, isNot(other));
    });

    test('notification ids are stable, positive and never the call id', () {
      // The background isolate must compute the same id the main one drew,
      // so this cannot depend on String.hashCode.
      expect(CallNotificationService.idFor('chat:t1'), 1223351084);
      final ids = List.generate(500, (i) => CallNotificationService.idFor('chat:$i'));
      expect(ids.every((id) => id > 0 && id != 8801), isTrue);
      expect(ids.toSet().length, ids.length);
    });
  });
}
