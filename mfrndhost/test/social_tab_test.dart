// The Social tab: the creator's own catalogue, and the way into the composer.
//
// Two things here are easy to break and invisible until a creator opens the
// app. The tab is built by the shell before the console's first read has
// landed, so the list has to wait for the creator id rather than settle on an
// empty grid; and the composer must be *pushed* over the tab rather than
// swapped into it, because it clears the drafts it staged on the way out.

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/controllers/call_controller.dart';
import 'package:fidha_dating_app/controllers/my_content_controller.dart';
import 'package:fidha_dating_app/controllers/provider_console_controller.dart';
import 'package:fidha_dating_app/controllers/wallet_controller.dart';
import 'package:fidha_dating_app/core/media/upload_service.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/repositories/call_repository.dart';
import 'package:fidha_dating_app/data/repositories/content_repository.dart';
import 'package:fidha_dating_app/data/repositories/media_repository.dart';
import 'package:fidha_dating_app/data/repositories/provider_repository.dart';
import 'package:fidha_dating_app/data/repositories/wallet_repository.dart';
import 'package:fidha_dating_app/views/home/tabs/social_tab.dart';

const _creatorId = 'c1';

Map<String, dynamic> _profile() => {
      'userId': _creatorId,
      'name': 'Aisha',
      'displayName': 'Aisha',
      'pricing': {'audioPerMinute': 5},
      'availability': {'acceptingCalls': true, 'acceptingChats': true},
      'verification': {'state': 'approved'},
      'stats': {
        'subscriberCount': 12,
        'contentCount': 2,
        'totalEarnedCredits': 340,
      },
      'onboarded': true,
    };

Map<String, dynamic> _post({
  required String id,
  required String visibility,
  String? moderationState,
  int viewCount = 0,
}) =>
    {
      'id': id,
      'creatorId': _creatorId,
      'caption': 'caption $id',
      'visibility': visibility,
      'entitled': true,
      'priceCredits': visibility == 'paid' ? 50 : null,
      'mediaCount': 1,
      // No media URLs on purpose: this test is about the grid, and a real
      // presigned URL would send the image widget to the network.
      'media': const [],
      'moderationState': moderationState ?? 'approved',
      'stats': {'viewCount': viewCount, 'unlockCount': 0, 'earnedCredits': 0},
    };

List<Map<String, dynamic>> _defaultCatalogue() => [
      _post(id: 'p1', visibility: 'public', viewCount: 9),
      _post(id: 'p2', visibility: 'paid', moderationState: 'rejected'),
    ];

/// Records every path the tab asks for, so "did it ever fetch the posts?" is
/// answerable rather than inferred from what happens to be on screen.
class _Harness {
  _Harness({List<Map<String, dynamic>>? catalogue})
      : catalogue = catalogue ?? _defaultCatalogue();

  /// The posts the creator's content endpoint answers with.
  final List<Map<String, dynamic>> catalogue;

  final List<String> paths = [];

  late final ApiClient api = ApiClient(
    httpClient: MockClient((request) async {
      final path = request.url.path;
      paths.add(path);
      if (path.endsWith('/api/provider/me')) {
        return http.Response(jsonEncode(_profile()), 200);
      }
      if (path.endsWith('/api/provider/me/earnings')) {
        return http.Response(
          jsonEncode({'balance': 340, 'transactions': [], 'nextCursor': null}),
          200,
        );
      }
      if (path.contains('/api/creators/$_creatorId/content')) {
        return http.Response(
          jsonEncode({'content': catalogue, 'nextCursor': null}),
          200,
        );
      }
      return http.Response(jsonEncode({}), 200);
    }),
  );

  late final MediaRepository media = MediaRepository(api);
  late final UploadService uploads = UploadService(repository: media);

  late final ProviderConsoleController console = ProviderConsoleController(
    repository: ProviderRepository(api),
    uploads: uploads,
    media: media,
    socket: SocketService(),
    call: CallController(
      socket: SocketService(),
      repository: CallRepository(api),
      wallet: WalletController(WalletRepository(api)),
    ),
  );

  late final MyContentController content = MyContentController(
    content: ContentRepository(api),
    uploads: uploads,
    console: console,
  );

  /// Registers both controllers the way the shell does, with the content one
  /// created **before** the console has read anything.
  void register() {
    Get.put(console);
    Get.put(content);
  }

  bool get fetchedPosts =>
      paths.any((p) => p.contains('/api/creators/$_creatorId/content'));
}

Future<void> _pump(WidgetTester tester) async {
  await tester.pumpWidget(
    const GetMaterialApp(home: Scaffold(body: SocialTab())),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => Get.testMode = true);
  tearDown(Get.reset);

  testWidgets('the grid loads once the console supplies the creator id',
      (tester) async {
    final harness = _Harness();
    harness.register();

    // The controller's own onReady has nothing to ask for yet — the creator id
    // lives on the profile, and the console has not read it.
    expect(harness.fetchedPosts, isFalse);

    await harness.console.load();
    await tester.pump();
    await _pump(tester);

    expect(harness.fetchedPosts, isTrue);
    expect(harness.content.posts.length, 2);
  });

  testWidgets('a taken-down post is badged, not hidden', (tester) async {
    final harness = _Harness();
    harness.register();
    await harness.console.load();
    await _pump(tester);

    // Both posts are on screen — the creator always sees their own work.
    expect(find.text('Public'), findsOneWidget);
    expect(find.text('50 coins'), findsOneWidget);
    expect(find.text('Taken down'), findsOneWidget);
  });

  testWidgets('the stats strip reads the profile, not the loaded page',
      (tester) async {
    final harness = _Harness();
    harness.register();
    await harness.console.load();
    await _pump(tester);

    expect(find.text('12'), findsOneWidget); // subscribers
    expect(find.text('340'), findsOneWidget); // lifetime credits
  });

  testWidgets('an account with nothing published is pointed at the composer',
      (tester) async {
    // The creator has published nothing at all, rather than a list this test
    // emptied by hand — the controller refetches on its own and would refill it.
    final harness = _Harness(catalogue: const []);
    harness.register();
    await harness.console.load();
    await _pump(tester);

    expect(find.text('Nothing posted yet'), findsOneWidget);
    expect(find.text('Create your first post'), findsOneWidget);
  });

  testWidgets('New post pushes the composer over the tab', (tester) async {
    final harness = _Harness();
    harness.register();
    await harness.console.load();
    await _pump(tester);

    await tester.tap(find.text('New post'));
    await tester.pumpAndSettle();

    // The composer is a route of its own: the tab is still underneath it, and
    // popping comes back here rather than to a blank stack.
    expect(find.text('Who can see it'), findsOneWidget);
    expect(Get.key.currentState!.canPop(), isTrue);
  });
}
