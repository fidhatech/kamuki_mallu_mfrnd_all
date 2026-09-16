// A creator's posts on her profile, as a member sees them.
//
// They used to render as one 3-up thumbnail grid of everything she publishes,
// which got both halves wrong: a locked post shrank to a padlock the size of a
// fingernail — no price, no item count, no CTA, because `PostCard`'s compact
// mode has nowhere to put them — and free, subscriber and for-sale work all
// sat in one undifferentiated wall. The profile now splits the three streams
// across a tab bar and renders each as a full-width card.

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/controllers/call_controller.dart';
import 'package:fidha_dating_app/controllers/wallet_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/repositories/call_repository.dart';
import 'package:fidha_dating_app/data/repositories/content_repository.dart';
import 'package:fidha_dating_app/data/repositories/creator_repository.dart';
import 'package:fidha_dating_app/data/repositories/subscription_repository.dart';
import 'package:fidha_dating_app/data/repositories/wallet_repository.dart';
import 'package:fidha_dating_app/views/content/widgets/post_card.dart';
import 'package:fidha_dating_app/views/creator/creator_profile_view.dart';

const _creatorId = 'c1';

/// A socket that never connects — [CallController] only registers handlers.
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

Map<String, dynamic> _profileJson() => {
      'id': _creatorId,
      'displayName': 'Aria',
      'online': true,
      'bio': 'Evenings only.',
      'pricing': {
        'audioPerMinute': 5,
        'videoPerMinute': 8,
        'chatPerMinute': 3,
        'subscriptionWeekly': 49,
      },
      'availability': {
        'acceptingCalls': true,
        'acceptingChats': true,
        'acceptingAudioCalls': true,
        'acceptingVideoCalls': true,
      },
      'stats': {'subscriberCount': 3, 'contentCount': 2},
      'access': {
        'audio': {'allowed': true, 'rate': 5},
        'video': {'allowed': true, 'rate': 8},
        'chat': {'allowed': true, 'rate': 3},
        'content': {'allowed': true},
      },
    };

/// One entitled post and one locked behind a subscription — the pair the grid
/// rendered identically.
List<Map<String, dynamic>> _posts() => [
      {
        'id': 'p1',
        'creatorId': _creatorId,
        'caption': 'Sunset from the balcony',
        'visibility': 'public',
        'entitled': true,
        'mediaCount': 1,
        'media': const [],
        'stats': {'viewCount': 42},
      },
      {
        'id': 'p2',
        'creatorId': _creatorId,
        'visibility': 'subscribers',
        'entitled': false,
        'reason': 'subscription_required',
        'mediaCount': 3,
        'media': const [],
        'stats': {'viewCount': 0},
      },
    ];

void _register() {
  final api = ApiClient(
    httpClient: MockClient((request) async {
      final path = request.url.path;
      if (path.contains('/api/creators/$_creatorId/content')) {
        return http.Response(
          jsonEncode({'content': _posts(), 'nextCursor': null}),
          200,
        );
      }
      if (path.endsWith('/api/creators/$_creatorId')) {
        return http.Response(jsonEncode(_profileJson()), 200);
      }
      return http.Response(jsonEncode({}), 200);
    }),
  );

  Get.put(CreatorRepository(api));
  Get.put(ContentRepository(api));
  Get.put(SubscriptionRepository(api));
  final wallet = Get.put(WalletController(WalletRepository(api)));
  Get.put(
    CallController(
      socket: _SilentSocket(),
      repository: CallRepository(api),
      wallet: wallet,
    ),
  );
}

/// A tall viewport, because the whole point of the change is that a post is
/// now a screenful rather than a thumbnail: on a phone-sized surface the
/// sliver list simply never builds the second card, and the test would be
/// measuring the viewport instead of the layout.
Future<void> _pump(WidgetTester tester) async {
  tester.view.devicePixelRatio = 1.0;
  tester.view.physicalSize = const Size(420, 2600);
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    const GetMaterialApp(home: CreatorProfileView(creatorId: _creatorId)),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUp(() {
    Get.testMode = true;
    _register();
  });
  tearDown(Get.reset);

  testWidgets('the first tab shows the public posts, as full-width cards',
      (tester) async {
    await _pump(tester);

    final cards = tester.widgetList<PostCard>(find.byType(PostCard)).toList();
    expect(cards.length, 1, reason: 'only the public post belongs on Posts');
    expect(cards.single.compact, isFalse,
        reason: 'the profile shows the feed card, not the thumbnail');
    expect(find.text('Sunset from the balcony'), findsOneWidget);
  });

  testWidgets('Exclusive holds the subscriber post, and says what opens it',
      (tester) async {
    await _pump(tester);

    await tester.tap(find.text('Exclusive'));
    await tester.pumpAndSettle();

    expect(find.byType(PostCard), findsOneWidget);
    // All of this is dropped in compact mode, which is why the old grid made a
    // subscribers-only post indistinguishable from one that was for sale.
    expect(find.text('Subscribers only'), findsWidgets);
    expect(find.text('3 items'), findsOneWidget);
  });

  testWidgets('a stream this creator does not run says so in its own words',
      (tester) async {
    await _pump(tester);

    await tester.tap(find.text('Sold'));
    await tester.pumpAndSettle();

    expect(find.byType(PostCard), findsNothing);
    expect(find.text('Aria isn\'t selling any posts right now.'),
        findsOneWidget);
  });
}
