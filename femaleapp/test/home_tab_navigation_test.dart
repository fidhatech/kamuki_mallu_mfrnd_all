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
import 'package:fidha_dating_app/views/home/home_tab.dart';

/// A socket that never connects — the inbox only needs it to register handlers.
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

ApiClient _emptyInboxApi() => ApiClient(
      httpClient: MockClient((_) async => http.Response(
          jsonEncode({'threads': [], 'nextCursor': null}), 200)),
    );

void main() {
  setUp(() => Get.testMode = true);
  tearDown(Get.reset);

  group('HomeShellController', () {
    test('a user and a creator get different destinations', () {
      expect(HomeShellController(isCreator: false).tabs, HomeTab.forUser);
      expect(HomeShellController(isCreator: true).tabs, HomeTab.forCreator);
    });

    test('go() resolves a destination to this role\'s index', () {
      final creator = HomeShellController(isCreator: true);

      // Social is the creator's second destination and a user has no such tab
      // at all — which is exactly why callers name the destination instead of
      // passing a number.
      expect(HomeTab.forCreator.indexOf(HomeTab.social), 1);
      expect(HomeTab.forUser.contains(HomeTab.social), isFalse);

      creator.go(HomeTab.social);
      expect(creator.index.value, 1);
      expect(creator.current, HomeTab.social);

      creator.go(HomeTab.chat);
      expect(creator.index.value, 2);
      expect(creator.current, HomeTab.chat);
    });

    test('a destination this role does not have is ignored', () {
      final creator = HomeShellController(isCreator: true)
        ..go(HomeTab.earnings);
      expect(creator.current, HomeTab.earnings);

      // A creator has no Discover tab. The call should do nothing rather than
      // bounce them somewhere arbitrary.
      creator.go(HomeTab.discover);
      expect(creator.current, HomeTab.earnings);
    });

    test('select() ignores an index outside the bar', () {
      final user = HomeShellController(isCreator: false)..select(3);
      expect(user.current, HomeTab.wallet);

      user.select(99);
      user.select(-1);
      expect(user.current, HomeTab.wallet);
    });
  });

  group('no screen pushes a tab body as a route', () {
    // A tab body has no Scaffold and no bottom bar. Pushing one is the bug
    // this whole change fixes, so the source is checked directly — a widget
    // test can only cover the call sites someone remembered to write one for.
    test('the source contains no Get.to of a tab body', () {
      const bodies = [
        'DiscoveryView',
        'FeedView',
        'ChatInboxView',
        'WalletView',
        'ConsoleView',
        'SocialTab',
        'EarningsView',
      ];

      final offenders = <String>[];
      for (final file in Directory('lib').listSync(recursive: true)) {
        if (file is! File || !file.path.endsWith('.dart')) continue;
        if (file.path.endsWith('home_shell.dart')) continue; // the one owner
        final source = file.readAsStringSync();
        for (final body in bodies) {
          if (source.contains('Get.to(() => const $body())')) {
            offenders.add('${file.path} → $body');
          }
        }
      }

      expect(offenders, isEmpty,
          reason: 'switch tabs with HomeShellController.go() instead');
    });
  });

  group('the empty inbox', () {
    testWidgets('"Browse creators" switches to Discover instead of pushing '
        'a route', (tester) async {
      final api = _emptyInboxApi();
      final shell = Get.put(HomeShellController(isCreator: false));
      Get.put(
        ChatInboxController(
          repository: ChatRepository(api),
          media: MediaRepository(api),
          socket: _SilentSocket(),
        ),
      );

      // Start where the user was: the Chat tab.
      shell.go(HomeTab.chat);

      await tester.pumpWidget(
        const MaterialApp(home: Scaffold(body: ChatInboxView())),
      );
      await tester.pumpAndSettle();

      expect(find.text('Browse creators'), findsOneWidget);

      await tester.tap(find.text('Browse creators'));
      await tester.pumpAndSettle();

      expect(shell.current, HomeTab.discover,
          reason: 'the bottom bar should now be on Discover');
      expect(tester.takeException(), isNull);
    });

    testWidgets('leaves the navigation stack alone', (tester) async {
      final api = _emptyInboxApi();
      Get.put(HomeShellController(isCreator: false)).go(HomeTab.chat);
      Get.put(
        ChatInboxController(
          repository: ChatRepository(api),
          media: MediaRepository(api),
          socket: _SilentSocket(),
        ),
      );

      final navigator = GlobalKey<NavigatorState>();
      var routes = 0;

      await tester.pumpWidget(
        MaterialApp(
          navigatorKey: navigator,
          navigatorObservers: [_CountingObserver(() => routes++)],
          home: const Scaffold(body: ChatInboxView()),
        ),
      );
      await tester.pumpAndSettle();
      final before = routes;

      await tester.tap(find.text('Browse creators'));
      await tester.pumpAndSettle();

      // The old bug pushed a second, bottom-bar-less copy of Discovery on top
      // of the shell. Nothing should be stacked now.
      expect(routes, before);
      expect(navigator.currentState!.canPop(), isFalse);
    });
  });
}

class _CountingObserver extends NavigatorObserver {
  _CountingObserver(this.onPush);
  final VoidCallback onPush;

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) =>
      onPush();
}
