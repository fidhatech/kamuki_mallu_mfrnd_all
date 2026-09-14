// The code field hides a real TextField under the digit boxes so autofill and
// paste keep working. These cover the parts that behaviour can break.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:fidha_dating_app/core/widgets/otp_code_field.dart';

void main() {
  Future<void> pumpField(
    WidgetTester tester, {
    required TextEditingController controller,
    required ValueChanged<String> onCompleted,
    int length = 6,
  }) {
    return tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: OtpCodeField(
            controller: controller,
            onCompleted: onCompleted,
            length: length,
            autofocus: false,
          ),
        ),
      ),
    );
  }

  testWidgets('renders one box per digit and fires once the code is whole',
      (tester) async {
    final controller = TextEditingController();
    final completed = <String>[];

    await pumpField(
      tester,
      controller: controller,
      onCompleted: completed.add,
    );

    await tester.enterText(find.byType(TextField), '48291');
    await tester.pump();
    expect(completed, isEmpty, reason: 'five of six digits is not a code yet');
    expect(find.text('4'), findsOneWidget);
    expect(find.text('1'), findsOneWidget);

    // Pasting or autofilling the whole code submits it in one go.
    await tester.enterText(find.byType(TextField), '482915');
    await tester.pump();
    expect(completed, ['482915']);
  });

  testWidgets('the length is configurable, not baked into the layout',
      (tester) async {
    final controller = TextEditingController();
    final completed = <String>[];

    await pumpField(
      tester,
      controller: controller,
      onCompleted: completed.add,
      length: 4,
    );

    await tester.enterText(find.byType(TextField), '4829');
    await tester.pump();
    expect(completed, ['4829']);
  });

  testWidgets('non-digits never reach the code', (tester) async {
    final controller = TextEditingController();

    await pumpField(
      tester,
      controller: controller,
      onCompleted: (_) {},
    );

    await tester.enterText(find.byType(TextField), '48-29 15');
    await tester.pump();
    expect(controller.text, '482915');
  });
}
