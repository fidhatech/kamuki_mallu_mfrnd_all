import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:fidha_dating_app/data/models/creator_model.dart';
import 'package:fidha_dating_app/views/discovery/widgets/creator_card.dart';

CreatorSummary _creator({
  bool audio = true,
  bool video = true,
  int audioRate = 10,
  int videoRate = 20,
}) =>
    CreatorSummary.fromJson({
      'id': 'c1',
      'name': 'Aria',
      'displayName': 'Aria',
      'age': 26,
      'online': true,
      'languages': ['hindi', 'english'],
      'pricing': {'audioPerMinute': audioRate, 'videoPerMinute': videoRate},
      'availability': {
        'acceptingCalls': audio || video,
        'acceptingChats': true,
        'acceptingAudioCalls': audio,
        'acceptingVideoCalls': video,
      },
    });

/// Renders one card in the same box the discovery grid gives it, so an
/// overflow here is an overflow there.
Future<List<String>> _pumpCard(
  WidgetTester tester, {
  required CreatorSummary creator,
  required double screenWidth,
  required double textScale,
  String? preparing,
  void Function(String)? onCall,
}) async {
  const crossAxisCount = 2;
  const gridPadding = 32.0; // 16 each side
  const gutter = 14.0;
  const aspectRatio = 0.58; // must match DiscoveryView's grid delegate
  final tileWidth =
      (screenWidth - gridPadding - gutter * (crossAxisCount - 1)) /
          crossAxisCount;

  await tester.pumpWidget(
    MediaQuery(
      data: MediaQueryData(textScaler: TextScaler.linear(textScale)),
      child: MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: tileWidth,
              height: tileWidth / aspectRatio,
              child: CreatorCard(
                creator: creator,
                onTap: () {},
                onCall: onCall ?? (_) {},
                preparing: preparing,
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pump();

  return tester
      .takeException()
      .toString()
      .split('\n')
      .where((line) => line.contains('overflow'))
      .toList();
}

void main() {
  group('a discovery card offers the call types the creator accepts', () {
    testWidgets('both switches on draws both rates', (tester) async {
      await _pumpCard(tester,
          creator: _creator(), screenWidth: 390, textScale: 1.0);

      expect(find.text('10/min'), findsOneWidget);
      expect(find.text('20/min'), findsOneWidget);
      expect(find.text('Not taking calls'), findsNothing);
    });

    testWidgets('video off draws only the audio button', (tester) async {
      await _pumpCard(tester,
          creator: _creator(video: false), screenWidth: 390, textScale: 1.0);

      expect(find.text('10/min'), findsOneWidget);
      expect(find.text('20/min'), findsNothing);
      expect(find.byIcon(Icons.videocam_rounded), findsNothing);
    });

    testWidgets('audio off draws only the video button', (tester) async {
      await _pumpCard(tester,
          creator: _creator(audio: false), screenWidth: 390, textScale: 1.0);

      expect(find.text('20/min'), findsOneWidget);
      expect(find.text('10/min'), findsNothing);
    });

    testWidgets('both off says so rather than offering a dead button',
        (tester) async {
      await _pumpCard(tester,
          creator: _creator(audio: false, video: false),
          screenWidth: 390,
          textScale: 1.0);

      expect(find.text('Not taking calls'), findsOneWidget);
      expect(find.text('10/min'), findsNothing);
      expect(find.text('20/min'), findsNothing);
    });

    testWidgets('a free call type says Free, not 0/min', (tester) async {
      await _pumpCard(tester,
          creator: _creator(audioRate: 0),
          screenWidth: 390,
          textScale: 1.0);

      expect(find.text('Free'), findsOneWidget);
      expect(find.text('0/min'), findsNothing);
    });

    testWidgets('a tap reports the call type rather than acting on its own',
        (tester) async {
      final tapped = <String>[];
      await _pumpCard(
        tester,
        creator: _creator(),
        screenWidth: 390,
        textScale: 1.0,
        onCall: tapped.add,
      );

      await tester.tap(find.text('20/min'));
      await tester.pump();
      expect(tapped, ['video']);

      await tester.tap(find.text('10/min'));
      await tester.pump();
      expect(tapped, ['video', 'audio']);
    });

    testWidgets('the pill being checked with the server cannot be tapped again',
        (tester) async {
      final tapped = <String>[];
      await _pumpCard(
        tester,
        creator: _creator(),
        screenWidth: 390,
        textScale: 1.0,
        preparing: 'video',
        onCall: tapped.add,
      );

      // The label is replaced by a spinner's row, so tap the pill itself.
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      await tester.tap(find.byType(CircularProgressIndicator));
      await tester.pump();
      expect(tapped, isEmpty);
    });
  });

  group('the card still fits once the buttons are on it', () {
    // 320 is the narrowest phone still in circulation; 1.3 is a common
    // accessibility text size.
    for (final width in [320.0, 360.0, 390.0, 411.0]) {
      for (final scale in [1.0, 1.3]) {
        testWidgets('no overflow at ${width.toInt()}dp, text scale $scale',
            (tester) async {
          final overflows = await _pumpCard(
            tester,
            creator: _creator(),
            screenWidth: width,
            textScale: scale,
          );
          expect(overflows, isEmpty, reason: overflows.join('\n'));
        });
      }
    }
  });
}
