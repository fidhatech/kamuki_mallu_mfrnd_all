// The discovery chip row picks a language, not a sort.
//
// Every creator the server lists is online and has audio, video or chat
// switched on, so there is no Online toggle and no Popular / New / Price: the
// only question left is which language. "Online" is the all-languages chip,
// and it is where the screen opens. The list also refetches by itself when the
// server says a creator came online, went offline, or flipped a switch.

import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/controllers/discovery_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/repositories/creator_repository.dart';

/// Captures handlers instead of binding them to a real socket, so a test can
/// play the server's side of an event.
class _FakeSocket extends SocketService {
  final Map<String, void Function(dynamic)> handlers = {};
  final List<void Function()> connectListeners = [];

  @override
  void addConnectListener(void Function() listener) =>
      connectListeners.add(listener);

  @override
  void removeConnectListener(void Function() listener) =>
      connectListeners.remove(listener);

  void reconnects() {
    for (final listener in List.of(connectListeners)) {
      listener();
    }
  }

  @override
  void on(String event, void Function(dynamic data) handler) =>
      handlers[event] = handler;

  @override
  void off(String event, [void Function(dynamic data)? handler]) =>
      handlers.remove(event);

  void serverSends(String event, [dynamic data]) => handlers[event]?.call(data);
}

/// Records the query of every discovery request, so "what did the server
/// actually get asked" is answerable rather than inferred from the chips.
class _Harness {
  final List<Map<String, String>> queries = [];
  final _FakeSocket socket = _FakeSocket();

  late final DiscoveryController controller = DiscoveryController(
    CreatorRepository(
      ApiClient(
        httpClient: MockClient((request) async {
          if (request.url.path.endsWith('/api/creators')) {
            queries.add(request.url.queryParameters);
          }
          return http.Response(
            jsonEncode({'creators': [], 'nextCursor': null}),
            200,
          );
        }),
      ),
    ),
    socket,
  );

  Map<String, String> get lastQuery => queries.last;
}

void main() {
  setUp(() => Get.testMode = true);
  tearDown(Get.reset);

  test('opens on Online — every language — and asks for no sort', () async {
    final harness = _Harness();
    expect(harness.controller.activeLanguage, isNull);

    await harness.controller.refreshList();
    expect(harness.lastQuery.containsKey('language'), isFalse);
    expect(harness.lastQuery.containsKey('sort'), isFalse);
    expect(harness.lastQuery.containsKey('online'), isFalse);
  });

  test('picking a language asks the server for it, and Online clears it',
      () async {
    final harness = _Harness();
    final controller = harness.controller;

    controller.selectLanguage('malayalam');
    await Future<void>.delayed(Duration.zero);
    expect(controller.activeLanguage, 'malayalam');
    expect(harness.lastQuery['language'], 'malayalam');

    controller.selectLanguage('tamil');
    await Future<void>.delayed(Duration.zero);
    expect(harness.lastQuery['language'], 'tamil');

    controller.selectLanguage(null);
    await Future<void>.delayed(Duration.zero);
    expect(controller.activeLanguage, isNull);
    expect(harness.lastQuery.containsKey('language'), isFalse);
  });

  test('re-picking the active language does not refetch', () async {
    final harness = _Harness();
    harness.controller.selectLanguage('hindi');
    await Future<void>.delayed(Duration.zero);
    final before = harness.queries.length;

    harness.controller.selectLanguage('hindi');
    await Future<void>.delayed(Duration.zero);
    expect(harness.queries.length, before);
  });

  test('a language survives the filter sheet', () async {
    final harness = _Harness();
    final controller = harness.controller;
    controller.selectLanguage('telugu');
    await Future<void>.delayed(Duration.zero);

    // What the sheet hands back: its own filters, the language carried along.
    controller.applyFilters(
      controller.filters.value.copyWith(hasContent: true),
    );
    await Future<void>.delayed(Duration.zero);

    expect(harness.lastQuery['language'], 'telugu');
    expect(harness.lastQuery['hasContent'], 'true');
    // The badge counts only what the sheet owns; the chip row shows language.
    expect(controller.filters.value.activeCount, 1);
  });

  test('a burst of creators:changed refetches page one once', () async {
    final harness = _Harness();
    final controller = harness.controller;
    controller.onReady();
    await Future<void>.delayed(Duration.zero);
    final before = harness.queries.length;

    for (var i = 0; i < 5; i++) {
      harness.socket.serverSends('creators:changed', {'creatorId': 'c$i'});
    }
    await Future<void>.delayed(const Duration(milliseconds: 1700));

    expect(harness.queries.length, before + 1);

    controller.onClose();
    expect(harness.socket.handlers.containsKey('creators:changed'), isFalse);
  });

  test('a call refused as offline refetches, so the stale card goes', () async {
    final harness = _Harness();
    harness.controller.onReady();
    await Future<void>.delayed(Duration.zero);
    final before = harness.queries.length;

    harness.socket.serverSends('call:error', {'code': 'busy'});
    await Future<void>.delayed(Duration.zero);
    expect(harness.queries.length, before, reason: 'busy is not gone');

    harness.socket.serverSends('call:error', {'code': 'provider_offline'});
    await Future<void>.delayed(Duration.zero);
    expect(harness.queries.length, before + 1);

    harness.socket.serverSends('call:error', {'code': 'creator_unavailable'});
    await Future<void>.delayed(Duration.zero);
    expect(harness.queries.length, before + 2);
  });

  test('a socket reconnect refetches what it may have missed', () async {
    final harness = _Harness();
    harness.controller.onReady();
    await Future<void>.delayed(Duration.zero);
    final before = harness.queries.length;

    harness.socket.reconnects();
    await Future<void>.delayed(const Duration(milliseconds: 1700));
    expect(harness.queries.length, before + 1);

    harness.controller.onClose();
    expect(harness.socket.connectListeners, isEmpty);
  });
}
