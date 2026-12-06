// The creator profile editor. The two things worth pinning down are that it
// only sends what actually changed (the PATCH is partial by contract) and that
// the API's own rules — a 500-character bio, an 18+ date of birth — are visible
// in the controls rather than arriving as a `400`.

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
import 'package:fidha_dating_app/views/creator_console/edit_profile_view.dart';

class _StubProviderRepository extends ProviderRepository {
  _StubProviderRepository({this.suspended = false}) : super(ApiClient());

  final bool suspended;

  /// Every body the editor sent, in order.
  final List<Map<String, dynamic>> patches = [];

  String displayName = 'Aria';
  String bio = 'Voice artist, late nights';
  List<String> languages = ['hindi'];

  ProviderProfile get _profile => ProviderProfile.fromJson({
        'userId': 'p1',
        'name': 'Aria',
        'displayName': displayName,
        'bio': bio,
        'gender': 'female',
        'dateOfBirth': '2000-03-14T00:00:00.000Z',
        'age': 26,
        'languages': languages,
        'categories': const ['music'],
        'pricing': {'audioPerMinute': 10, 'videoPerMinute': 20},
        'availability': {'acceptingCalls': true, 'acceptingChats': true},
        'verification': {
          'state': suspended ? 'rejected' : 'approved',
          if (suspended) 'rejectionReason': 'Reported by several users',
        },
      });

  @override
  Future<ProviderProfile> me() async => _profile;

  @override
  Future<EarningsSummary> earnings({String? cursor}) async =>
      EarningsSummary.empty;

  @override
  Future<ProviderProfile> updateProfile({
    String? displayName,
    String? bio,
    String? gender,
    DateTime? dateOfBirth,
    List<String>? languages,
    List<String>? categories,
    String? profilePhotoId,
    String? coverPhotoId,
  }) async {
    patches.add({
      if (displayName != null) 'displayName': displayName,
      if (bio != null) 'bio': bio,
      if (gender != null) 'gender': gender,
      if (dateOfBirth != null) 'dateOfBirth': dateOfBirth,
      if (languages != null) 'languages': languages,
      if (categories != null) 'categories': categories,
    });
    if (displayName != null) this.displayName = displayName;
    if (bio != null) this.bio = bio;
    if (languages != null) this.languages = languages;
    return _profile;
  }
}

Future<_StubProviderRepository> _pumpEditor(
  WidgetTester tester, {
  bool suspended = false,
}) async {
  // The editor is a tall form; give the test a viewport that fits all of it so
  // a field being off-screen is never mistaken for a field being absent.
  tester.view.devicePixelRatio = 1.0;
  tester.view.physicalSize = const Size(420, 2400);
  addTearDown(tester.view.reset);

  final api = ApiClient();
  final repo = _StubProviderRepository(suspended: suspended);
  final console = ProviderConsoleController(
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
  Get.put<ProviderConsoleController>(console);
  await console.load();

  await tester.pumpWidget(const MaterialApp(home: EditProfileView()));
  await tester.pump();
  return repo;
}

void main() {
  tearDown(Get.reset);

  testWidgets('it opens seeded with what the server has', (tester) async {
    await _pumpEditor(tester);

    expect(find.text('Aria'), findsOneWidget);
    expect(find.text('Voice artist, late nights'), findsOneWidget);
    expect(find.text('0/500'), findsNothing);
    expect(find.text('25/500'), findsOneWidget);
    // 14/03/2000 is 26 on any date after mid-March 2026.
    expect(find.textContaining('14/03/2000'), findsOneWidget);
  });

  testWidgets('the bio counter tracks what is typed, up to the API cap',
      (tester) async {
    await _pumpEditor(tester);

    await tester.enterText(find.byType(TextFormField).last, 'Hello');
    await tester.pump();
    expect(find.text('5/500'), findsOneWidget);

    // The 500-character cap is the API's, and it is enforced while typing
    // rather than arriving as a `400` after a lost paragraph.
    await tester.enterText(find.byType(TextFormField).last, 'x' * 600);
    await tester.pump();
    expect(find.text('500/500'), findsOneWidget);
  });

  testWidgets('saving sends only the fields that changed', (tester) async {
    final repo = await _pumpEditor(tester);

    await tester.enterText(find.byType(TextFormField).first, 'Aria V');
    await tester.pump();
    await tester.tap(find.text('Save changes'));
    await tester.pumpAndSettle();

    expect(repo.patches, hasLength(1));
    expect(repo.patches.single.keys, ['displayName']);
    expect(repo.patches.single['displayName'], 'Aria V');
  });

  testWidgets('saving with nothing changed sends no request', (tester) async {
    final repo = await _pumpEditor(tester);

    await tester.tap(find.text('Save changes'));
    await tester.pumpAndSettle();

    expect(repo.patches, isEmpty);
  });

  testWidgets('an empty display name is refused before any request',
      (tester) async {
    final repo = await _pumpEditor(tester);

    await tester.enterText(find.byType(TextFormField).first, '');
    await tester.pump();
    await tester.tap(find.text('Save changes'));
    await tester.pumpAndSettle();

    expect(repo.patches, isEmpty);
    expect(find.text('Pick a name people will see'), findsOneWidget);
  });

  testWidgets('adding a language sends the whole list, not a delta',
      (tester) async {
    final repo = await _pumpEditor(tester);

    await tester.tap(find.text('english'));
    await tester.pump();
    await tester.tap(find.text('Save changes'));
    await tester.pumpAndSettle();

    expect(repo.patches.single['languages'], ['hindi', 'english']);
  });

  testWidgets('a suspended creator is told their photos are hidden',
      (tester) async {
    await _pumpEditor(tester, suspended: true);

    expect(
      find.textContaining('visible to you only'),
      findsOneWidget,
    );
  });
}
