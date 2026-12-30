// Pull-to-refresh has to work on the screens people actually retry on.
//
// Every tab already wrapped its list in a RefreshIndicator, but a list shorter
// than the viewport cannot overscroll under Android's default physics — so the
// gesture did nothing on exactly the states that need it: an empty inbox, a
// discovery result that matched nobody, a new account's feed. The fix is
// AlwaysScrollableScrollPhysics on the scrollable inside each indicator.

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/controllers/chat_inbox_controller.dart';
import 'package:fidha_dating_app/controllers/home_shell_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/repositories/chat_repository.dart';
import 'package:fidha_dating_app/data/repositories/media_repository.dart';
import 'package:fidha_dating_app/views/chat/chat_inbox_view.dart';

class _SilentSocket extends SocketService {
  @override
  void connect(String token) {}
  @override
  void on(String event, void Function(dynamic) handler) {}
  @override
  void off(String event, [void Function(dynamic)? handler]) {}
  @override
  void emit(String event, Map<String, dynamic> data) {}
  @override
  void addConnectListener(void Function() listener) {}
  @override
  void removeConnectListener(void Function() listener) {}
}

void main() {
  setUp(() => Get.testMode = true);
  tearDown(Get.reset);

  testWidgets('an empty inbox can still be pulled to refresh', (tester) async {
    var fetches = 0;
    final api = ApiClient(
      httpClient: MockClient((request) async {
        if (request.url.path.endsWith('/api/chat/threads')) fetches++;
        return http.Response(
          jsonEncode({'threads': [], 'nextCursor': null}),
          200,
        );
      }),
    );
    Get.put(HomeShellController(isCreator: false));
    Get.put(
      ChatInboxController(
        repository: ChatRepository(api),
        media: MediaRepository(api),
        socket: _SilentSocket(),
      ),
    );

    await tester.pumpWidget(
      const MaterialApp(home: Scaffold(body: ChatInboxView())),
    );
    await tester.pumpAndSettle();

    final afterFirstLoad = fetches;
    expect(afterFirstLoad, greaterThan(0));

    // The empty state is a fraction of the viewport — the case that used to
    // swallow the gesture entirely.
    await tester.fling(find.byType(ListView), const Offset(0, 320), 1000);
    await tester.pumpAndSettle();

    expect(fetches, greaterThan(afterFirstLoad),
        reason: 'the pull should have refetched the thread list');
  });

  test('every screen with a RefreshIndicator stays pullable when short', () {
    // A source check rather than a widget test per screen: the trap is easy to
    // reintroduce on a new tab, and a widget test only covers the screens
    // somebody remembered to write one for.
    final offenders = <String>[];
    for (final file in Directory('lib/views').listSync(recursive: true)) {
      if (file is! File || !file.path.endsWith('.dart')) continue;
      final source = file.readAsStringSync();
      if (!source.contains('RefreshIndicator(')) continue;
      if (!source.contains('AlwaysScrollableScrollPhysics')) {
        offenders.add(file.path);
      }
    }

    expect(offenders, isEmpty,
        reason: 'give the scrollable inside the indicator '
            'physics: const AlwaysScrollableScrollPhysics()');
  });
}
