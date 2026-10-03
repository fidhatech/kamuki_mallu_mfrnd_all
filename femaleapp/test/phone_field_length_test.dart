import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:fidha_dating_app/core/widgets/app_phone_field.dart';

Future<void> _pumpField(WidgetTester tester, TextEditingController controller) {
  return tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: AppPhoneField(
          controller: controller,
          dialCode: DialCode.india,
          onDialCodeChanged: (_) {},
          maxDigits: 10,
        ),
      ),
    ),
  );
}

void main() {
  testWidgets('stops accepting digits at ten', (tester) async {
    final controller = TextEditingController();
    await _pumpField(tester, controller);

    await tester.enterText(find.byType(TextField), '98765432109999');
    await tester.pump();

    expect(controller.text, '9876543210');
  });

  testWidgets('spaces do not eat into the ten-digit allowance', (tester) async {
    final controller = TextEditingController();
    await _pumpField(tester, controller);

    // A character limit would have cut this to '98765 4321' — nine digits.
    await tester.enterText(find.byType(TextField), '98765 43210');
    await tester.pump();

    expect(controller.text, '98765 43210');
  });

  testWidgets('a shorter number is left alone', (tester) async {
    final controller = TextEditingController();
    await _pumpField(tester, controller);

    await tester.enterText(find.byType(TextField), '98765');
    await tester.pump();

    expect(controller.text, '98765');
  });

  testWidgets('non-digits are still filtered by the allow-list',
      (tester) async {
    final controller = TextEditingController();
    await _pumpField(tester, controller);

    await tester.enterText(find.byType(TextField), '98a76b54321');
    await tester.pump();

    expect(controller.text, '987654321');
  });
}
