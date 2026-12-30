import 'package:fidha_dating_app/views/auth/widgets/auth_scaffold.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// An onboarding step is often the only route (the wizard resumed after sign-in
/// or a restart), where a plain pop does nothing. Back must reach the step's
/// own handler from both the arrow and the system back gesture.
void main() {
  Widget step(VoidCallback onBack) => MaterialApp(
        home: AuthScaffold(
          title: 'When\'s your birthday?',
          showBack: true,
          onBack: onBack,
          child: const SizedBox(),
        ),
      );

  testWidgets('the back arrow runs onBack on a root step', (tester) async {
    var calls = 0;
    await tester.pumpWidget(step(() => calls++));
    await tester.pumpAndSettle();

    await tester.tap(find.byTooltip('Back'));
    await tester.pump();

    expect(calls, 1);
  });

  testWidgets('system back runs onBack instead of closing the app',
      (tester) async {
    var calls = 0;
    await tester.pumpWidget(step(() => calls++));
    await tester.pumpAndSettle();

    await tester.binding.handlePopRoute();
    await tester.pump();

    expect(calls, 1);
    expect(find.text('When\'s your birthday?'), findsOneWidget);
  });
}
