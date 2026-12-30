import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/controllers/discovery_controller.dart';
import 'package:fidha_dating_app/controllers/wallet_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/data/models/house_creators.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/core/utils/after_build.dart';
import 'package:fidha_dating_app/data/repositories/creator_repository.dart';
import 'package:fidha_dating_app/data/repositories/wallet_repository.dart';

/// The invariant these tests protect:
///
/// **No observable is mutated while the framework is building.** GetX turns a
/// mutation into `setState` on every listening `Obx`, and Flutter throws if
/// one of those sits outside the subtree currently being built —
/// "this Obx widget cannot be marked as needing to build". The throw aborts
/// the rest of that build, so the symptom is a black screen rather than a red
/// error box.
///
/// Whether the throw actually fires depends on where the listening `Obx`
/// happens to sit, which makes it a flaky thing to assert. The mutation
/// happening mid-build is the real defect, so that is what is measured here.

ApiClient _api() => ApiClient(
      httpClient: MockClient((request) async {
        if (request.url.path.endsWith('/creators')) {
          return http.Response(
              jsonEncode({'creators': [], 'nextCursor': null}), 200);
        }
        return http.Response(
            jsonEncode({'balance': 5000, 'transactions': []}), 200);
      }),
    );

bool _isBuildPhase(SchedulerPhase phase) =>
    phase == SchedulerPhase.persistentCallbacks ||
    phase == SchedulerPhase.midFrameMicrotasks;

/// A screen that kicks off a fetch as it appears — the shape of every list
/// screen in the app.
class _Screen extends StatefulWidget {
  const _Screen({required this.onInitState});

  final VoidCallback onInitState;

  @override
  State<_Screen> createState() => _ScreenState();
}

class _ScreenState extends State<_Screen> {
  @override
  void initState() {
    super.initState();
    widget.onInitState();
  }

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

void main() {
  setUp(() => Get.testMode = true);
  tearDown(Get.reset);

  group('a fetch started as a screen appears', () {
    /// Records the scheduler phase at the moment `loading` first flips.
    Future<List<SchedulerPhase>> phasesFor(
      WidgetTester tester, {
      required bool deferred,
    }) async {
      final wallet = WalletController(WalletRepository(_api()));
      final phases = <SchedulerPhase>[];
      wallet.loading
          .listen((_) => phases.add(SchedulerBinding.instance.schedulerPhase));

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Column(
              children: [
                Obx(() => Text('${wallet.loading.value}')),
                _Screen(
                  onInitState: deferred
                      ? () => afterBuild(wallet.load)
                      : wallet.load,
                ),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      return phases;
    }

    testWidgets('never touches an observable mid-build', (tester) async {
      final phases = await phasesFor(tester, deferred: true);

      expect(phases, isNotEmpty, reason: 'the fetch should still have run');
      expect(
        phases.where(_isBuildPhase),
        isEmpty,
        reason: 'a mutation during build is what blacks the screen out',
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('would touch one mid-build without the deferral — the bug '
        'this guards', (tester) async {
      final phases = await phasesFor(tester, deferred: false);

      expect(
        phases.first,
        SchedulerPhase.persistentCallbacks,
        reason: 'calling load() straight from initState is the defect',
      );
    });
  });

  group('controllers fetch on onReady, not onInit', () {
    testWidgets('Get.put during build leaves observables alone',
        (tester) async {
      late DiscoveryController controller;
      final phases = <SchedulerPhase>[];

      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (_) {
              // The pattern every screen uses: the controller is constructed
              // inside build, via a field initializer or Get.find.
              controller = Get.put(
                DiscoveryController(CreatorRepository(_api()), SocketService()),
              );
              controller.loading.listen((_) =>
                  phases.add(SchedulerBinding.instance.schedulerPhase));
              return Obx(() => Text('${controller.loading.value}'));
            },
          ),
        ),
      );

      // onInit ran inside that build and must not have fetched.
      expect(phases.where(_isBuildPhase), isEmpty);
      expect(tester.takeException(), isNull);

      await tester.pumpAndSettle();

      // onReady fired after the frame, and the fetch ran and completed.
      expect(phases, isNotEmpty, reason: 'onReady should have fetched');
      expect(controller.loading.value, isFalse);
      // An empty server page leaves only the house profiles.
      expect(controller.creators.map((c) => c.id),
          HouseCreators.all.map((c) => c.id));
      expect(tester.takeException(), isNull);
    });
  });

  group('afterBuild', () {
    testWidgets('runs immediately when nothing is building', (tester) async {
      var ran = false;
      afterBuild(() => ran = true);
      expect(ran, isTrue, reason: 'no build in progress, no reason to wait');
    });

    testWidgets('defers to after the frame when called mid-build',
        (tester) async {
      SchedulerPhase? phaseWhenRun;

      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (_) {
              afterBuild(() => phaseWhenRun =
                  SchedulerBinding.instance.schedulerPhase);
              return const SizedBox.shrink();
            },
          ),
        ),
      );

      // pumpWidget completes a whole frame, post-frame callbacks included, so
      // the action has run by now — the point is *when*.
      expect(phaseWhenRun, isNotNull);
      expect(phaseWhenRun, SchedulerPhase.postFrameCallbacks);
      expect(_isBuildPhase(phaseWhenRun!), isFalse);
    });
  });
}
