import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/controllers/chat_inbox_controller.dart';
import 'package:fidha_dating_app/controllers/chat_thread_controller.dart';
import 'package:fidha_dating_app/controllers/wallet_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/models/chat_model.dart';
import 'package:fidha_dating_app/data/repositories/chat_repository.dart';
import 'package:fidha_dating_app/data/repositories/media_repository.dart';
import 'package:fidha_dating_app/data/repositories/wallet_repository.dart';

/// A socket that records what was emitted and lets a test push server events
/// back, without opening a connection.
class FakeSocket extends SocketService {
  final List<({String event, Map<String, dynamic> data})> emitted = [];
  final Map<String, List<void Function(dynamic)>> _handlers = {};

  @override
  void connect(String token) {}

  @override
  void on(String event, void Function(dynamic) handler) =>
      _handlers.putIfAbsent(event, () => []).add(handler);

  @override
  void off(String event, [void Function(dynamic)? handler]) {
    if (handler == null) {
      _handlers.remove(event);
    } else {
      _handlers[event]?.remove(handler);
    }
  }

  @override
  void emit(String event, Map<String, dynamic> data) =>
      emitted.add((event: event, data: data));

  @override
  void addConnectListener(void Function() listener) {}

  @override
  void removeConnectListener(void Function() listener) {}

  /// Pushes a server → client event at whoever registered for it.
  void fire(String event, Map<String, dynamic> data) {
    for (final handler in List.of(_handlers[event] ?? const [])) {
      handler(data);
    }
  }

  Map<String, dynamic>? lastEmit(String event) {
    for (var i = emitted.length - 1; i >= 0; i--) {
      if (emitted[i].event == event) return emitted[i].data;
    }
    return null;
  }
}

const _me = 'user-1';
const _peer = 'creator-1';
const _threadId = 'thread-1';

void main() {
  late FakeSocket socket;
  late ChatThreadController controller;

  setUp(() {
    Get.testMode = true;

    // The transcript endpoint answers empty; everything in these tests
    // happens over the socket.
    final api = ApiClient(
      httpClient: MockClient((request) async {
        if (request.url.path.endsWith('/messages')) {
          return http.Response(
              jsonEncode({'messages': [], 'nextCursor': null}), 200);
        }
        return http.Response(jsonEncode({}), 200);
      }),
    );

    socket = FakeSocket();
    final chatRepo = ChatRepository(api);
    final inbox = Get.put(
      ChatInboxController(
        repository: chatRepo,
        media: MediaRepository(api),
        socket: socket,
      ),
    );

    controller = Get.put(
      ChatThreadController(
        repository: chatRepo,
        socket: socket,
        wallet: Get.put(WalletController(WalletRepository(api))),
        inbox: inbox,
        threadId: _threadId,
        peerId: _peer,
        peerName: 'Aria',
        myUserId: _me,
        chatRatePerMinute: 5,
      ),
      tag: _threadId,
    );

    // A paid creator needs a live session before the composer opens.
    controller.startSession();
    socket.fire('chat:session:started', {
      'sessionId': 'sess-1',
      'threadId': _threadId,
      'ratePerMinute': 5,
      'startedAt': '2026-09-08T10:00:00.000Z',
    });
  });

  tearDown(Get.reset);

  Map<String, dynamic> persisted(String clientMessageId, String id) => {
        'id': id,
        'threadId': _threadId,
        'senderId': _me,
        'type': 'text',
        'body': 'hello',
        'clientMessageId': clientMessageId,
        'createdAt': '2026-09-08T10:00:05.000Z',
      };

  group('optimistic sending', () {
    test('draws the message immediately, in a pending state', () {
      controller.sendText('hello');

      expect(controller.messages, hasLength(1));
      expect(controller.messages.first.status, MessageStatus.sending);
      expect(controller.messages.first.clientMessageId, isNotNull);
    });

    test('always sends a clientMessageId — retry safety depends on it', () {
      controller.sendText('hello');
      final sent = socket.lastEmit('chat:message:send')!;
      expect(sent['clientMessageId'], isNotNull);
      expect(sent['threadId'], _threadId);
    });

    test('the ack promotes the row to the server id and timestamp', () {
      controller.sendText('hello');
      final clientMessageId = controller.messages.first.clientMessageId!;

      socket.fire('chat:message:ack', {
        'clientMessageId': clientMessageId,
        'messageId': 'server-1',
        'createdAt': '2026-09-08T10:00:05.000Z',
      });

      expect(controller.messages, hasLength(1));
      expect(controller.messages.first.id, 'server-1');
      expect(controller.messages.first.status, MessageStatus.sent);
      // The server's clock decides order, not the device's.
      expect(controller.messages.first.createdAt,
          DateTime.parse('2026-09-08T10:00:05.000Z'));
    });

    test('the broadcast of your own message is not a second message', () {
      controller.sendText('hello');
      final clientMessageId = controller.messages.first.clientMessageId!;

      socket.fire('chat:message:ack', {
        'clientMessageId': clientMessageId,
        'messageId': 'server-1',
        'createdAt': '2026-09-08T10:00:05.000Z',
      });
      socket.fire(
          'chat:message:new', persisted(clientMessageId, 'server-1'));

      expect(controller.messages, hasLength(1));
    });

    test('a broadcast that beats the ack still reconciles, not duplicates',
        () {
      controller.sendText('hello');
      final clientMessageId = controller.messages.first.clientMessageId!;

      // Out of order on purpose: broadcast first, ack second.
      socket.fire(
          'chat:message:new', persisted(clientMessageId, 'server-1'));
      socket.fire('chat:message:ack', {
        'clientMessageId': clientMessageId,
        'messageId': 'server-1',
        'createdAt': '2026-09-08T10:00:05.000Z',
      });

      expect(controller.messages, hasLength(1));
      expect(controller.messages.first.id, 'server-1');
    });

    test('the same server message arriving twice is only drawn once', () {
      socket.fire('chat:message:new', {
        'id': 'server-9',
        'threadId': _threadId,
        'senderId': _peer,
        'type': 'text',
        'body': 'hi',
        'createdAt': '2026-09-08T10:00:09.000Z',
      });
      socket.fire('chat:message:new', {
        'id': 'server-9',
        'threadId': _threadId,
        'senderId': _peer,
        'type': 'text',
        'body': 'hi',
        'createdAt': '2026-09-08T10:00:09.000Z',
      });

      expect(controller.messages.where((m) => m.id == 'server-9'), hasLength(1));
    });

    test('a message for another thread is ignored', () {
      socket.fire('chat:message:new', {
        'id': 'other-1',
        'threadId': 'some-other-thread',
        'senderId': _peer,
        'type': 'text',
        'body': 'not for us',
      });
      expect(controller.messages, isEmpty);
    });

    test('a retry re-sends the SAME id — a new one would post twice', () {
      controller.sendText('hello');
      final clientMessageId = controller.messages.first.clientMessageId!;

      controller.retry(clientMessageId);

      final sends =
          socket.emitted.where((e) => e.event == 'chat:message:send').toList();
      expect(sends, hasLength(2));
      expect(sends[0].data['clientMessageId'], clientMessageId);
      expect(sends[1].data['clientMessageId'], clientMessageId);
      expect(controller.messages, hasLength(1));
    });
  });

  group('billing', () {
    test('a tick moves the confirmed figures, nothing else does', () {
      expect(controller.minutesBilled.value, 0);

      socket.fire('chat:session:billing-tick', {
        'sessionId': 'sess-1',
        'minutesBilled': 1,
        'payerBalance': 95,
      });

      expect(controller.minutesBilled.value, 1);
      expect(controller.payerBalance.value, 95);
      expect(controller.spentThisSession, 5);
    });

    test('a tick for a different session is ignored', () {
      socket.fire('chat:session:billing-tick', {
        'sessionId': 'someone-elses-session',
        'minutesBilled': 7,
        'payerBalance': 1,
      });
      expect(controller.minutesBilled.value, 0);
    });

    test('running out of credits ends the session and asks for a top-up', () {
      socket.fire('chat:session:ended', {
        'sessionId': 'sess-1',
        'reason': 'insufficient_balance',
        'minutesBilled': 3,
      });

      expect(controller.sessionState.value, ChatSessionState.ended);
      expect(controller.lastEndReason.value,
          ChatEndReason.insufficientBalance);
      expect(controller.needsTopUp.value, isTrue);
      expect(controller.canSend, isFalse);
    });

    test('an idle timeout ends it without blaming the wallet', () {
      socket.fire('chat:session:ended', {
        'sessionId': 'sess-1',
        'reason': 'idle_timeout',
        'minutesBilled': 2,
      });

      expect(controller.lastEndReason.value, ChatEndReason.idleTimeout);
      expect(controller.needsTopUp.value, isFalse);
    });
  });

  group('errors close the composer with the right reason', () {
    test('subscription_required asks for a subscription, not credits', () {
      socket.fire('chat:error',
          {'code': 'subscription_required', 'message': 'nope'});

      expect(controller.needsSubscription.value, isTrue);
      expect(controller.needsTopUp.value, isFalse);
      expect(controller.canSend, isFalse);
    });

    test('insufficient_balance asks for credits, not a subscription', () {
      socket.fire('chat:error',
          {'code': 'insufficient_balance', 'message': 'nope'});

      expect(controller.needsTopUp.value, isTrue);
      expect(controller.needsSubscription.value, isFalse);
    });

    test('session_inactive leaves pending messages retryable', () {
      controller.sendText('hello');
      socket.fire('chat:error',
          {'code': 'session_inactive', 'message': 'no session'});

      expect(controller.messages, hasLength(1));
      expect(controller.messages.first.status, MessageStatus.stalled);
    });
  });

  group('free creators', () {
    test('a null sessionId is a working chat, not a failure to start one', () {
      Get.delete<ChatThreadController>(tag: _threadId);

      final api = ApiClient(
        httpClient: MockClient((_) async =>
            http.Response(jsonEncode({'messages': [], 'nextCursor': null}), 200)),
      );
      final free = Get.put(
        ChatThreadController(
          repository: ChatRepository(api),
          socket: socket,
          wallet: Get.find<WalletController>(),
          inbox: Get.find<ChatInboxController>(),
          threadId: _threadId,
          peerId: _peer,
          peerName: 'Aria',
          myUserId: _me,
          chatRatePerMinute: 0,
        ),
        tag: 'free',
      );

      // No session is ever created, and the composer is open regardless.
      expect(free.isFree, isTrue);
      expect(free.canSend, isTrue);
      expect(free.sessionState.value, ChatSessionState.none);
    });
  });
}
