// What tapping a call button on a discovery card does, and — more to the point
// — what it refuses to do. The server evaluates the five refusal reasons in a
// fixed order and reports only the first, and that ordering is a product rule:
// a blocked user with an empty wallet is told `blocked`, and must never be sold
// credits they cannot use.

import 'package:flutter_test/flutter_test.dart';

import 'package:fidha_dating_app/controllers/discovery_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/api_exception.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/models/creator_model.dart';
import 'package:fidha_dating_app/data/repositories/creator_repository.dart';

class _StubCreatorRepository extends CreatorRepository {
  _StubCreatorRepository({this.answer, this.failure}) : super(ApiClient());

  final Map<String, dynamic>? answer;
  final ApiException? failure;

  @override
  Future<CreatorProfile> profile(String id) async {
    final error = failure;
    if (error != null) throw error;
    return CreatorProfile.fromJson(answer!);
  }
}

Map<String, dynamic> _profile({
  required Map<String, dynamic> videoVerdict,
  bool acceptingVideoCalls = true,
}) =>
    {
      'id': 'c1',
      'displayName': 'Aria',
      'online': true,
      'pricing': {'audioPerMinute': 10, 'videoPerMinute': 20},
      'availability': {
        'acceptingCalls': true,
        'acceptingChats': true,
        'acceptingAudioCalls': true,
        'acceptingVideoCalls': acceptingVideoCalls,
      },
      'access': {
        'audio': {'allowed': true, 'rate': 10},
        'video': videoVerdict,
        'chat': {'allowed': true, 'rate': 5},
      },
    };

Future<CardCallPlan> _plan({
  Map<String, dynamic>? answer,
  ApiException? failure,
}) {
  final controller = DiscoveryController(
    _StubCreatorRepository(answer: answer, failure: failure),
    SocketService(),
  );
  return controller.prepareCall('c1', 'video');
}

void main() {
  group('a card call button acts on the verdict, never on its own arithmetic',
      () {
    test('allowed rings, quoting the rate the verdict gave', () async {
      final plan = await _plan(
        answer: _profile(videoVerdict: {'allowed': true, 'rate': 20}),
      );
      expect(plan.kind, CardCallKind.start);
      expect(plan.rate, 20);
      expect(plan.name, 'Aria');
    });

    test('subscription_required offers a subscription, never credits',
        () async {
      final plan = await _plan(
        answer: _profile(videoVerdict: {
          'allowed': false,
          'reason': 'subscription_required',
          'requires': 'subscription',
          'rate': 20,
        }),
      );
      expect(plan.kind, CardCallKind.subscribe);
    });

    test('insufficient_balance offers credits, quoting one minute', () async {
      final plan = await _plan(
        answer: _profile(videoVerdict: {
          'allowed': false,
          'reason': 'insufficient_balance',
          'requires': 'credits',
          'rate': 20,
        }),
      );
      expect(plan.kind, CardCallKind.topUp);
      expect(plan.message, contains('20 coins'));
    });

    test('creator_unavailable refuses and offers no remedy', () async {
      final plan = await _plan(
        answer: _profile(
            videoVerdict: {'allowed': false, 'reason': 'creator_unavailable'}),
      );
      expect(plan.kind, CardCallKind.unavailable);
    });

    test('blocked drops the row and explains nothing', () async {
      final plan = await _plan(
        answer: _profile(videoVerdict: {'allowed': false, 'reason': 'blocked'}),
      );
      expect(plan.kind, CardCallKind.gone);
      expect(plan.message, isNull);
    });

    test('a reason we do not know about refuses rather than guessing',
        () async {
      final plan = await _plan(
        answer: _profile(
            videoVerdict: {'allowed': false, 'reason': 'something_new'}),
      );
      expect(plan.kind, CardCallKind.unavailable);
    });

    test('a call type the creator switched off is refused even when allowed',
        () async {
      final plan = await _plan(
        answer: _profile(
          videoVerdict: {'allowed': true, 'rate': 20},
          acceptingVideoCalls: false,
        ),
      );
      expect(plan.kind, CardCallKind.unavailable);
      expect(plan.message, contains('video'));
    });

    test('403 and 404 are both "gone", and are not distinguished', () async {
      for (final status in [403, 404]) {
        final plan = await _plan(
          failure: ApiException('nope', statusCode: status),
        );
        expect(plan.kind, CardCallKind.gone);
      }
    });

    test('any other failure is reported with the API\'s own message', () async {
      final plan = await _plan(
        failure: const ApiException('Service unavailable', statusCode: 503),
      );
      expect(plan.kind, CardCallKind.failed);
      expect(plan.message, 'Service unavailable');
    });

    test('the spinner is cleared however the request ended', () async {
      final controller = DiscoveryController(
        _StubCreatorRepository(
          failure: const ApiException('boom', statusCode: 500),
        ),
        SocketService(),
      );
      await controller.prepareCall('c1', 'audio');
      expect(controller.preparingCall.value, isNull);
      expect(controller.preparingTypeFor('c1'), isNull);
    });

    test('only the creator and type being checked shows a spinner', () {
      final controller = DiscoveryController(_StubCreatorRepository(), SocketService());
      controller.preparingCall.value = 'c1:video';
      expect(controller.preparingTypeFor('c1'), 'video');
      expect(controller.preparingTypeFor('c2'), isNull);
    });
  });
}
