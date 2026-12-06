import 'package:flutter_test/flutter_test.dart';

import 'package:fidha_dating_app/core/constants/auth_constants.dart';
import 'package:fidha_dating_app/data/models/creator_model.dart';

void main() {
  group('signup asks a gender and derives the role', () {
    test('a woman is a creator', () {
      expect(
        AuthConstants.roleForGender(AuthConstants.genderFemale),
        AuthConstants.roleServiceProvider,
      );
    });

    test('a man is a member', () {
      expect(
        AuthConstants.roleForGender(AuthConstants.genderMale),
        AuthConstants.roleUser,
      );
    });

    test('anything unexpected lands on the paying side, never the creator one',
        () {
      // Being wrong in this direction costs a user a studio they did not ask
      // for; being wrong the other way hands out a creator console.
      expect(AuthConstants.roleForGender(''), AuthConstants.roleUser);
      expect(AuthConstants.roleForGender('other'), AuthConstants.roleUser);
    });
  });

  group('audio and video are separate switches', () {
    test('a payload without the per-type fields falls back to acceptingCalls',
        () {
      final on = CreatorAvailability.fromJson(
          {'acceptingCalls': true, 'acceptingChats': false});
      expect(on.hasPerTypeFlags, isFalse);
      expect(on.acceptingAudioCalls, isTrue);
      expect(on.acceptingVideoCalls, isTrue);

      final off = CreatorAvailability.fromJson({'acceptingCalls': false});
      expect(off.acceptingAudioCalls, isFalse);
      expect(off.acceptingVideoCalls, isFalse);
    });

    test('the per-type fields win when the server sends them', () {
      final availability = CreatorAvailability.fromJson({
        'acceptingCalls': true,
        'acceptingAudioCalls': true,
        'acceptingVideoCalls': false,
      });
      expect(availability.hasPerTypeFlags, isTrue);
      expect(availability.acceptsCallType('audio'), isTrue);
      expect(availability.acceptsCallType('video'), isFalse);
    });

    test('an unknown call type is treated as audio, like the server does', () {
      final availability = CreatorAvailability.fromJson({
        'acceptingCalls': true,
        'acceptingAudioCalls': false,
        'acceptingVideoCalls': true,
      });
      expect(availability.acceptsCallType('something-new'), isFalse);
    });

    test('the combined flag is derived, never set by hand', () {
      const both = CreatorAvailability(
        acceptingCalls: true,
        acceptingAudioCalls: true,
        acceptingVideoCalls: true,
      );

      final videoOnly = both.copyWith(acceptingAudioCalls: false);
      expect(videoOnly.acceptingCalls, isTrue,
          reason: 'video is still a call as far as the backend is concerned');
      expect(videoOnly.acceptingAudioCalls, isFalse);

      final neither = videoOnly.copyWith(acceptingVideoCalls: false);
      expect(neither.acceptingCalls, isFalse);
    });

    test('toggling chats leaves both call switches alone', () {
      const availability = CreatorAvailability(
        acceptingCalls: true,
        acceptingChats: true,
        acceptingAudioCalls: true,
        acceptingVideoCalls: false,
      );
      final next = availability.copyWith(acceptingChats: false);
      expect(next.acceptingChats, isFalse);
      expect(next.acceptingAudioCalls, isTrue);
      expect(next.acceptingVideoCalls, isFalse);
      expect(next.acceptingCalls, isTrue);
    });

    test('a missing availability object is no availability at all', () {
      final availability = CreatorAvailability.fromJson(null);
      expect(availability.acceptingCalls, isFalse);
      expect(availability.acceptingAudioCalls, isFalse);
      expect(availability.acceptingVideoCalls, isFalse);
      expect(availability.hasPerTypeFlags, isFalse);
    });
  });

  group('discovery rows carry the switches the card draws its buttons from',
      () {
    test('a creator taking voice calls only', () {
      final creator = CreatorSummary.fromJson({
        'id': 'c1',
        'name': 'Aria',
        'online': true,
        'pricing': {'audioPerMinute': 10, 'videoPerMinute': 20},
        'access': {'audio': 'open', 'video': 'subscribers_only'},
        'availability': {
          'acceptingCalls': true,
          'acceptingChats': true,
          'acceptingAudioCalls': true,
          'acceptingVideoCalls': false,
        },
      });

      expect(creator.availability.acceptingAudioCalls, isTrue);
      expect(creator.availability.acceptingVideoCalls, isFalse);
      // The access rule is still only good for a lock badge.
      expect(creator.requiresSubscriptionFor('video'), isTrue);
      expect(creator.pricing.rateFor('audio'), 10);
    });
  });
}
