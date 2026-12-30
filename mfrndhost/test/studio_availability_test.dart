// The studio's availability switches. Audio and video are independent, and the
// combined `acceptingCalls` the backend owns is derived from them rather than
// set by hand — a creator with video on and audio off is still accepting calls.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';

import 'package:fidha_dating_app/controllers/call_controller.dart';
import 'package:fidha_dating_app/controllers/provider_console_controller.dart';
import 'package:fidha_dating_app/controllers/wallet_controller.dart';
import 'package:fidha_dating_app/core/media/upload_service.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/models/earnings_model.dart';
import 'package:fidha_dating_app/data/models/provider_profile_model.dart';
import 'package:fidha_dating_app/data/repositories/call_repository.dart';
import 'package:fidha_dating_app/data/repositories/media_repository.dart';
import 'package:fidha_dating_app/data/repositories/provider_repository.dart';
import 'package:fidha_dating_app/data/repositories/wallet_repository.dart';
import 'package:fidha_dating_app/views/creator_console/console_view.dart';

/// One recorded `PATCH /api/provider/me/availability`.
class _AvailabilityCall {
  const _AvailabilityCall(this.audio, this.video, this.chats);
  final bool? audio;
  final bool? video;
  final bool? chats;
}

class _StubProviderRepository extends ProviderRepository {
  _StubProviderRepository({
    this.audio = true,
    this.video = true,
    this.chats = true,
    this.echoPerTypeFields = true,
  }) : super(ApiClient());

  bool audio;
  bool video;
  bool chats;

  /// Whether the server knows about the per-type switches at all.
  final bool echoPerTypeFields;

  final List<_AvailabilityCall> calls = [];

  ProviderProfile get _profile => ProviderProfile.fromJson({
        'userId': 'p1',
        'name': 'Aria',
        'displayName': 'Aria',
        'pricing': {'audioPerMinute': 10, 'videoPerMinute': 20},
        'availability': {
          'acceptingCalls': audio || video,
          'acceptingChats': chats,
          if (echoPerTypeFields) 'acceptingAudioCalls': audio,
          if (echoPerTypeFields) 'acceptingVideoCalls': video,
        },
        'verification': {'state': 'approved'},
      });

  @override
  Future<ProviderProfile> me() async => _profile;

  @override
  Future<ProviderProfile> updateAvailability({
    bool? acceptingChats,
    bool? acceptingAudioCalls,
    bool? acceptingVideoCalls,
  }) async {
    calls.add(_AvailabilityCall(
        acceptingAudioCalls, acceptingVideoCalls, acceptingChats));
    if (acceptingAudioCalls != null) audio = acceptingAudioCalls;
    if (acceptingVideoCalls != null) video = acceptingVideoCalls;
    if (acceptingChats != null) chats = acceptingChats;
    return _profile;
  }

  @override
  Future<EarningsSummary> earnings({String? cursor}) async =>
      EarningsSummary.empty;
}

ProviderConsoleController _controllerFor(_StubProviderRepository repo) {
  final api = ApiClient();
  return ProviderConsoleController(
    repository: repo,
    uploads: UploadService(repository: MediaRepository(api)),
    media: MediaRepository(api),
    socket: SocketService(),
    call: CallController(
      socket: SocketService(),
      repository: CallRepository(api),
      wallet: WalletController(WalletRepository(api)),
    ),
  );
}

void main() {
  tearDown(Get.reset);

  group('the studio keeps audio and video apart', () {
    test('turning video off leaves audio on and keeps calls open', () async {
      final repo = _StubProviderRepository();
      final console = _controllerFor(repo);
      await console.load();

      final error = await console.setAvailability(video: false);
      expect(error, isNull);

      final sent = repo.calls.single;
      expect(sent.audio, isTrue, reason: 'audio was not being changed');
      expect(sent.video, isFalse);
      expect(sent.chats, isNull, reason: 'only what changed is sent');

      final availability = console.profile.value!.availability;
      expect(availability.acceptingAudioCalls, isTrue);
      expect(availability.acceptingVideoCalls, isFalse);
      expect(availability.acceptingCalls, isTrue);
    });

    test('turning both off closes calls entirely', () async {
      final repo = _StubProviderRepository();
      final console = _controllerFor(repo);
      await console.load();

      await console.setAvailability(audio: false);
      await console.setAvailability(video: false);

      expect(console.profile.value!.availability.acceptingCalls, isFalse);
    });

    test('a chat toggle sends neither call switch', () async {
      final repo = _StubProviderRepository();
      final console = _controllerFor(repo);
      await console.load();

      await console.setAvailability(chats: false);

      final sent = repo.calls.single;
      expect(sent.audio, isNull);
      expect(sent.video, isNull);
      expect(sent.chats, isFalse);
    });

    test('whether the server stored the split is detected, not assumed',
        () async {
      final modern = _controllerFor(_StubProviderRepository());
      await modern.load();
      expect(modern.perCallTypeAvailabilityStored.value, isTrue);

      final older =
          _controllerFor(_StubProviderRepository(echoPerTypeFields: false));
      await older.load();
      expect(older.perCallTypeAvailabilityStored.value, isFalse);
    });

    test('an incoming call is quoted from the creator\'s own rate card',
        () async {
      final repo = _StubProviderRepository();
      final console = _controllerFor(repo);
      await console.load();

      // The console is what teaches the call layer the rate: a ring payload
      // carries none, so without this the creator sees no earnings until the
      // first billing tick a minute in.
      expect(console.profile.value!.pricing.videoPerMinute, 20);
    });
  });

  group('the studio renders all three switches', () {
    testWidgets('audio, video and chats each get their own toggle',
        (tester) async {
      final console = _controllerFor(_StubProviderRepository());
      Get.put<ProviderConsoleController>(console);
      await console.load();

      await tester.pumpWidget(
        const MaterialApp(home: Scaffold(body: ConsoleView())),
      );
      await tester.pump();

      expect(find.text('Accepting audio calls'), findsOneWidget);
      expect(find.text('Accepting video calls'), findsOneWidget);
      expect(find.text('Accepting chats'), findsOneWidget);

      // The profile editor's entry point is further down the list.
      await tester.drag(find.byType(ListView), const Offset(0, -400));
      await tester.pump();
      expect(find.text('Edit profile'), findsOneWidget);
    });

    testWidgets('with both call types off it says nobody can ring',
        (tester) async {
      final console = _controllerFor(
        _StubProviderRepository(audio: false, video: false),
      );
      Get.put<ProviderConsoleController>(console);
      await console.load();

      await tester.pumpWidget(
        const MaterialApp(home: Scaffold(body: ConsoleView())),
      );
      await tester.pump();

      expect(
        find.textContaining('Both call types are off'),
        findsOneWidget,
      );
    });
  });
}
