// The composer's media strip. The bug this pins down: the strip was a plain
// StatelessWidget reading an observable list, with a single `setState` after
// the whole picker loop — so a picked photo appeared late and its progress ring
// never cleared when the upload confirmed. Everything that moves during an
// upload is now rendered from the controller's list inside an Obx.

import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';

import 'package:fidha_dating_app/controllers/my_content_controller.dart';
import 'package:fidha_dating_app/controllers/provider_console_controller.dart';
import 'package:fidha_dating_app/controllers/call_controller.dart';
import 'package:fidha_dating_app/controllers/wallet_controller.dart';
import 'package:fidha_dating_app/core/media/upload_service.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/api_exception.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/data/models/media_model.dart';
import 'package:fidha_dating_app/data/repositories/call_repository.dart';
import 'package:fidha_dating_app/data/repositories/content_repository.dart';
import 'package:fidha_dating_app/data/repositories/media_repository.dart';
import 'package:fidha_dating_app/data/repositories/provider_repository.dart';
import 'package:fidha_dating_app/data/repositories/wallet_repository.dart';
import 'package:fidha_dating_app/views/creator_console/create_post_view.dart';

/// An upload the test drives by hand: it reports the progress it is told to,
/// and finishes only when the test says so.
class _ScriptedUploadService extends UploadService {
  _ScriptedUploadService(MediaRepository repo) : super(repository: repo);

  final Completer<String> finish = Completer<String>();
  ValueChanged<UploadProgress>? _report;

  /// Set to fail the upload instead of completing it.
  ApiException? failure;

  @override
  Future<String> upload({
    required File file,
    required String kind,
    int? width,
    int? height,
    double? durationSec,
    ValueChanged<UploadProgress>? onProgress,
  }) async {
    _report = onProgress;
    final error = failure;
    if (error != null) throw error;
    return finish.future;
  }

  void report(double fraction) =>
      _report?.call(UploadProgress(fraction: fraction, label: 'Uploading…'));
}

({MyContentController controller, _ScriptedUploadService uploads}) _build() {
  final api = ApiClient();
  final mediaRepo = MediaRepository(api);
  final uploads = _ScriptedUploadService(mediaRepo);
  final console = ProviderConsoleController(
    repository: ProviderRepository(api),
    uploads: uploads,
    media: mediaRepo,
    socket: SocketService(),
    call: CallController(
      socket: SocketService(),
      repository: CallRepository(api),
      wallet: WalletController(WalletRepository(api)),
    ),
  );
  final controller = MyContentController(
    content: ContentRepository(api),
    uploads: uploads,
    console: console,
  );
  return (controller: controller, uploads: uploads);
}

/// A real file on disk, because the strip renders it with `Image.file`.
File _imageFile() {
  final dir = Directory.systemTemp.createTempSync('draft');
  final file = File('${dir.path}/pick.png');
  // A 1x1 PNG. Image.file needs decodable bytes to avoid an error widget.
  file.writeAsBytesSync(<int>[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, //
    0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
    0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
    0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
    0x42, 0x60, 0x82,
  ]);
  addTearDown(() => dir.deleteSync(recursive: true));
  return file;
}

Future<void> _pumpComposer(
  WidgetTester tester,
  MyContentController controller,
) async {
  tester.view.devicePixelRatio = 1.0;
  tester.view.physicalSize = const Size(420, 1600);
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    GetMaterialApp(home: CreatePostView(controller: controller)),
  );
  await tester.pump();
}

void main() {
  tearDown(Get.reset);

  testWidgets('a picked file is on screen before its upload finishes',
      (tester) async {
    final built = _build();
    await _pumpComposer(tester, built.controller);

    expect(find.byType(Image), findsNothing);

    // Not awaited: this is the state *during* the upload, which is exactly what
    // used to be invisible.
    final pick = built.controller.addDrafts([_imageFile()]);
    await tester.pump();

    expect(find.byType(Image), findsOneWidget, reason: 'thumbnail is staged');
    expect(find.text('Starting…'), findsOneWidget);
    expect(find.text('Ready'), findsNothing);

    built.uploads.finish.complete('media-1');
    await pick;
    await tester.pump();

    // The spinner clears and the file reads as uploaded — the actual complaint.
    expect(find.text('Starting…'), findsNothing);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(find.text('Ready'), findsOneWidget);
  });

  testWidgets('progress is rendered as it is reported', (tester) async {
    final built = _build();
    await _pumpComposer(tester, built.controller);

    final pick = built.controller.addDrafts([_imageFile()]);
    await tester.pump();

    built.uploads.report(0.42);
    await tester.pump();
    expect(find.text('42%'), findsOneWidget);

    built.uploads.report(0.95);
    await tester.pump();
    expect(find.text('95%'), findsOneWidget);

    built.uploads.finish.complete('media-1');
    await pick;
    await tester.pump();
    expect(find.text('95%'), findsNothing);
  });

  testWidgets('Publish stays disabled until the upload confirms',
      (tester) async {
    final built = _build();
    await _pumpComposer(tester, built.controller);

    final pick = built.controller.addDrafts([_imageFile()]);
    await tester.pump();
    expect(find.textContaining('Still uploading'), findsOneWidget);
    expect(built.controller.canPublish, isFalse);

    built.uploads.finish.complete('media-1');
    await pick;
    await tester.pump();

    expect(find.textContaining('Still uploading'), findsNothing);
    expect(built.controller.canPublish, isTrue);
  });

  testWidgets('a failed upload keeps the thumbnail and offers a retry',
      (tester) async {
    final built = _build();
    built.uploads.failure =
        const ApiException('File is too large', statusCode: 413);
    await _pumpComposer(tester, built.controller);

    await built.controller.addDrafts([_imageFile()]);
    await tester.pump();

    // The file does not vanish — a thumbnail that disappears reads as "the app
    // lost my photo".
    expect(find.byType(Image), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
    expect(built.controller.hasFailedDrafts, isTrue);
    expect(built.controller.canPublish, isFalse);
    expect(find.textContaining('didn\'t upload'), findsOneWidget);
  });

  testWidgets('tapping a failed thumbnail uploads it again', (tester) async {
    final built = _build();
    built.uploads.failure =
        const ApiException('Network error', statusCode: 500);
    await _pumpComposer(tester, built.controller);

    await built.controller.addDrafts([_imageFile()]);
    await tester.pump();
    expect(find.text('Retry'), findsOneWidget);

    built.uploads.failure = null;
    await tester.tap(find.text('Retry'));
    await tester.pump();
    expect(find.text('Starting…'), findsOneWidget);

    built.uploads.finish.complete('media-1');
    await tester.pumpAndSettle();
    expect(find.text('Ready'), findsOneWidget);
  });

  testWidgets('the add tile opens a camera-or-gallery sheet', (tester) async {
    final built = _build();
    await _pumpComposer(tester, built.controller);

    await tester.tap(find.text('Add'));
    await tester.pumpAndSettle();

    expect(find.text('Take a photo'), findsOneWidget);
    expect(find.text('Choose from gallery'), findsOneWidget);

    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(find.text('Take a photo'), findsNothing);
  });

  test('removing a draft keeps the teaser pointing at the same photo', () {
    final built = _build();
    final controller = built.controller;
    final first = DraftMedia(file: _imageFile());
    final second = DraftMedia(file: _imageFile());
    final third = DraftMedia(file: _imageFile());
    controller.drafts.addAll([first, second, third]);
    controller.previewIndex.value = 2;

    controller.removeDraft(first);
    expect(controller.previewIndex.value, 1,
        reason: 'the teaser is still the third file, now at index 1');

    controller.removeDraft(third);
    expect(controller.previewIndex.value, isNull,
        reason: 'the teaser itself was removed');
  });
}
