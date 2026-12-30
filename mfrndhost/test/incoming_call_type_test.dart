// An incoming call of a type the creator has switched off.
//
// Audio and video are two switches in the studio while the backend still stores
// one combined `acceptingCalls` (Gap 16), so a video call can reach a creator
// who has video off. She is not rung: the app declines it exactly as she would
// have, and the caller gets `call:rejected`.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';

import 'package:fidha_dating_app/controllers/call_controller.dart';
import 'package:fidha_dating_app/controllers/wallet_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/repositories/call_repository.dart';
import 'package:fidha_dating_app/data/repositories/wallet_repository.dart';

class _RecordingSocket extends SocketService {
  final List<(String, Map<String, dynamic>)> emitted = [];
  final Map<String, List<void Function(dynamic)>> handlers = {};

  @override
  void on(String event, void Function(dynamic data) handler) {
    handlers.putIfAbsent(event, () => []).add(handler);
  }

  @override
  void emit(String event, Map<String, dynamic> data) =>
      emitted.add((event, data));

  /// Delivers a server event to whatever the controller registered.
  void deliver(String event, Map<String, dynamic> data) {
    for (final handler in handlers[event] ?? const []) {
      handler(data);
    }
  }
}

({CallController call, _RecordingSocket socket}) _build() {
  final socket = _RecordingSocket();
  final api = ApiClient();
  final call = CallController(
    socket: socket,
    repository: CallRepository(api),
    wallet: WalletController(WalletRepository(api)),
  );
  call.registerListeners();
  // CallView resolves the controller from GetX when the accepted-ring path
  // pushes it.
  Get.put<CallController>(call);
  return (call: call, socket: socket);
}

/// The accepted-ring path pushes the call screen through GetX, so these run as
/// widget tests with a navigator in place rather than as plain unit tests.
Future<void> _pumpApp(WidgetTester tester) async {
  await tester.pumpWidget(
    const GetMaterialApp(home: Scaffold(body: SizedBox.shrink())),
  );
}

void main() {
  tearDown(Get.reset);

  testWidgets('a video ring is declined when video is switched off',
      (tester) async {
    await _pumpApp(tester);
    final built = _build();
    built.call.providerAcceptsCallType = (type) => type != 'video';

    built.socket.deliver('call:ring', {
      'callId': 'call-1',
      'callType': 'video',
      'callerName': 'Rahul',
    });

    expect(built.socket.emitted, hasLength(1));
    expect(built.socket.emitted.single.$1, 'call:reject');
    expect(built.socket.emitted.single.$2['callId'], 'call-1');
    expect(built.call.phase.value, CallPhase.idle,
        reason: 'nothing is shown, so there is nothing to dismiss');
    expect(built.call.peerName.value, isEmpty);
  });

  testWidgets('an audio ring still comes through for the same creator',
      (tester) async {
    await _pumpApp(tester);
    final built = _build();
    built.call.providerAcceptsCallType = (type) => type != 'video';
    built.call.providerRateResolver = (type) => type == 'video' ? 20 : 10;

    built.socket.deliver('call:ring', {
      'callId': 'call-2',
      'callType': 'audio',
      'callerName': 'Rahul',
    });

    // The ringing avatar pulses forever, so pump a frame rather than settle.
    await tester.pump(const Duration(milliseconds: 400));
    expect(built.socket.emitted, isEmpty);
    expect(built.call.phase.value, CallPhase.incoming);
    expect(built.call.peerName.value, 'Rahul');
    // The ring carries no rate, so the creator's own rate card labels what she
    // is about to earn — from the first second, not from the first tick.
    expect(built.call.ratePerMinute.value, 10);
  });

  testWidgets('with no guard installed every ring comes through',
      (tester) async {
    await _pumpApp(tester);
    final built = _build();

    built.socket.deliver('call:ring', {
      'callId': 'call-3',
      'callType': 'video',
      'callerName': 'Rahul',
    });

    await tester.pump(const Duration(milliseconds: 400));
    expect(built.call.phase.value, CallPhase.incoming);
    expect(built.call.isVideo, isTrue);
  });
}
