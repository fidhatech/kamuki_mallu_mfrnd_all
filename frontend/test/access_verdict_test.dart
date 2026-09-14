import 'package:flutter_test/flutter_test.dart';
import 'package:fidha_dating_app/data/models/creator_model.dart';
import 'package:fidha_dating_app/data/models/content_model.dart';
import 'package:fidha_dating_app/data/models/subscription_model.dart';
import 'package:fidha_dating_app/data/models/paginated.dart';
import 'package:fidha_dating_app/views/creator/widgets/access_action.dart';

void main() {
  group('access verdicts drive the button, not our own arithmetic', () {
    AccessAction actionFor(Map<String, dynamic> json) =>
        AccessAction.forVerdict(
          AccessVerdict.fromJson(json),
          feature: 'video',
          verb: 'Video',
        );

    test('allowed shows the rate and proceeds', () {
      final action = actionFor({'allowed': true, 'reason': null, 'rate': 20});
      expect(action.kind, AccessActionKind.proceed);
      expect(action.label, 'Video · 20/min');
      expect(action.enabled, isTrue);
    });

    test('a free feature says Free rather than 0/min', () {
      final action = actionFor({'allowed': true, 'rate': 0});
      expect(action.label, 'Video · Free');
    });

    test('subscription_required offers a subscription, never a top-up', () {
      final action = actionFor({
        'allowed': false,
        'reason': 'subscription_required',
        'requires': 'subscription',
        'rate': 20,
      });
      expect(action.kind, AccessActionKind.subscribe);
    });

    test('insufficient_balance offers a top-up quoting one minute', () {
      final action = actionFor({
        'allowed': false,
        'reason': 'insufficient_balance',
        'requires': 'credits',
        'rate': 20,
      });
      expect(action.kind, AccessActionKind.topUp);
      expect(action.label, 'Top up · 20/min');
      expect(action.helper, contains('20 credits'));
    });

    test('creator_unavailable disables and offers no remedy', () {
      final action =
          actionFor({'allowed': false, 'reason': 'creator_unavailable'});
      expect(action.kind, AccessActionKind.none);
      expect(action.enabled, isFalse);
    });

    test('blocked leaves the screen and never sells anything', () {
      final action = actionFor({'allowed': false, 'reason': 'blocked'});
      expect(action.kind, AccessActionKind.leave);
      expect(action.enabled, isFalse);
    });

    test('an unknown reason refuses rather than guessing it is allowed', () {
      final action =
          actionFor({'allowed': false, 'reason': 'something_new_from_the_api'});
      expect(action.kind, AccessActionKind.none);
      expect(action.enabled, isFalse);
    });

    test('a feature the profile omitted is a refusal, not permission', () {
      final profile = CreatorProfile.fromJson({
        'id': 'c1',
        'displayName': 'Aria',
        'access': {
          'audio': {'allowed': true, 'rate': 10},
        },
      });
      expect(profile.verdict('audio').allowed, isTrue);
      expect(profile.verdict('video').allowed, isFalse);
      expect(profile.verdict('video').reason, AccessReason.unknown);
    });
  });

  group('content entitlement', () {
    test('a locked post carries no media, only what the lock needs', () {
      final post = ContentPost.fromJson({
        'id': 'p1',
        'creatorId': 'c1',
        'visibility': 'paid',
        'priceCredits': 50,
        'unlockMode': 'timed',
        'unlockDurationHours': 48,
        'mediaCount': 3,
        'entitled': false,
        'reason': 'unlock_required',
        'media': <dynamic>[],
        'preview': {'url': 'https://s3/teaser.jpg', 'mimeType': 'image/jpeg'},
      });

      expect(post.entitled, isFalse);
      expect(post.media, isEmpty);
      expect(post.mediaCount, 3);
      expect(post.lockReason, LockReason.unlockRequired);
      expect(post.preview, isNotNull);
      // A timed price says what the money buys, not just a number.
      expect(post.priceLabel, '50 credits · 48h access');
    });

    test('a free post says Free, never 0 credits', () {
      final post = ContentPost.fromJson({
        'id': 'p2',
        'creatorId': 'c1',
        'visibility': 'public',
        'entitled': true,
        'priceCredits': 0,
      });
      expect(post.priceLabel, 'Free');
    });

    test('stats are read from the nested object or the flat fallback', () {
      final nested = ContentPost.fromJson({
        'id': 'p3',
        'creatorId': 'c1',
        'stats': {'viewCount': 812, 'unlockCount': 44, 'earnedCredits': 2200},
      });
      expect(nested.viewCount, 812);
      expect(nested.earnedCredits, 2200);
    });
  });

  group('subscriptions: active is the truth, status is bookkeeping', () {
    SubscriptionModel parse(String status, bool active) =>
        SubscriptionModel.fromJson({
          'id': 's1',
          'creatorId': 'c1',
          'status': status,
          'active': active,
          'expiresAt': '2026-09-12T18:30:00.000Z',
        });

    test('cancelled but still inside the paid week keeps access', () {
      final sub = parse('cancelled', true);
      expect(sub.active, isTrue);
      expect(sub.inGracePeriod, isTrue);
    });

    test('labelled active but already expired grants nothing', () {
      final sub = parse('active', false);
      expect(sub.active, isFalse);
      expect(sub.inGracePeriod, isFalse);
    });
  });

  group('cursor pagination', () {
    test('a null nextCursor is the end of the list', () {
      final page = Paginated.fromJson<String>(
        {
          'creators': [
            {'id': 'a'},
            {'id': 'b'},
          ],
          'nextCursor': null,
        },
        'creators',
        (json) => json['id'].toString(),
      );
      expect(page.items, ['a', 'b']);
      expect(page.hasMore, isFalse);
    });

    test('an empty-string cursor is treated as the end, not a valid page', () {
      final page = Paginated.fromJson<String>(
        {'creators': <dynamic>[], 'nextCursor': ''},
        'creators',
        (json) => json['id'].toString(),
      );
      expect(page.hasMore, isFalse);
    });
  });
}
