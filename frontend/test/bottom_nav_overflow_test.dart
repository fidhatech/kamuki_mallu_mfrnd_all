import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:fidha_dating_app/views/home/widgets/app_bottom_nav.dart';

/// The five destinations the user side of the app renders — the widest set,
/// and the one that overflowed.
const _userNav = [
  NavDestination(Icons.explore_rounded, 'Discover'),
  NavDestination(Icons.workspace_premium_rounded, 'Exclusive'),
  NavDestination(Icons.chat_bubble_rounded, 'Chat'),
  NavDestination(Icons.account_balance_wallet_rounded, 'Wallet'),
  NavDestination(Icons.person_rounded, 'Profile'),
];

const _creatorNav = [
  NavDestination(Icons.dashboard_rounded, 'Studio'),
  NavDestination(Icons.dynamic_feed_rounded, 'Social'),
  NavDestination(Icons.chat_bubble_rounded, 'Chat'),
  NavDestination(Icons.payments_rounded, 'Earnings'),
  NavDestination(Icons.person_rounded, 'Profile'),
];

Future<void> _pump(
  WidgetTester tester, {
  required List<NavDestination> destinations,
  required int index,
  required double width,
  required double textScale,
}) async {
  tester.view.devicePixelRatio = 1.0;
  tester.view.physicalSize = Size(width, 800);
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    MediaQuery(
      data: MediaQueryData(textScaler: TextScaler.linear(textScale)),
      child: MaterialApp(
        home: Scaffold(
          bottomNavigationBar: AppBottomNav(
            currentIndex: index,
            destinations: destinations,
            onTap: (_) {},
          ),
        ),
      ),
    ),
  );
  // Let the selection animation settle at its widest.
  await tester.pumpAndSettle();
}

void main() {
  // 320 is the narrowest phone still in circulation; 1.3 is a common
  // accessibility text size. The overflow that prompted this was 27px.
  const widths = [320.0, 360.0, 411.0, 480.0];
  const scales = [1.0, 1.3];

  for (final width in widths) {
    for (final scale in scales) {
      testWidgets(
        'five destinations fit at ${width.toInt()}dp, text scale $scale',
        (tester) async {
          for (var i = 0; i < _userNav.length; i++) {
            await _pump(
              tester,
              destinations: _userNav,
              index: i,
              width: width,
              textScale: scale,
            );
            expect(
              tester.takeException(),
              isNull,
              reason: 'overflowed with "${_userNav[i].label}" selected',
            );
          }
        },
      );
    }
  }

  testWidgets('the creator set fits too, at its narrowest', (tester) async {
    for (var i = 0; i < _creatorNav.length; i++) {
      await _pump(
        tester,
        destinations: _creatorNav,
        index: i,
        width: 320,
        textScale: 1.3,
      );
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('the selected destination is the only one showing a label',
      (tester) async {
    await _pump(
      tester,
      destinations: _userNav,
      index: 1,
      width: 360,
      textScale: 1.0,
    );

    expect(find.text('Exclusive'), findsOneWidget);
    expect(find.text('Discover'), findsNothing);
    expect(find.text('Wallet'), findsNothing);
  });
}
