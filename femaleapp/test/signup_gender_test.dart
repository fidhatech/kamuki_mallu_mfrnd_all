// Every app (Kamuki, MalluFriend, M FRND HOST) asks for a gender at signup,
// never for a role. Nobody picks "service provider"
// out of a dropdown: a woman signing up is a creator, a man is a member, and
// the role is derived from that one answer.

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:fidha_dating_app/core/di/app_binding.dart';
import 'package:fidha_dating_app/views/auth/complete_profile_view.dart';

void main() {
  const secureStorage =
      MethodChannel('plugins.it_nomads.com/flutter_secure_storage');

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(secureStorage, (call) async => null);
    AppBinding().dependencies();
  });

  tearDown(() {
    Get.reset();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(secureStorage, null);
  });

  Future<void> pump(WidgetTester tester) async {
    tester.view.physicalSize = const Size(420, 1400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(const GetMaterialApp(home: CompleteProfileView()));
    await tester.pump(const Duration(milliseconds: 300));
  }

  testWidgets('it asks male or female, not a role', (tester) async {
    await pump(tester);

    expect(find.text('I am'), findsOneWidget);
    expect(find.text('Male'), findsOneWidget);
    expect(find.text('Female'), findsOneWidget);

    // The old dropdown put the product's internal vocabulary in front of the
    // person signing up.
    expect(find.text('Service provider'), findsNothing);
    expect(find.text('Member'), findsNothing);
    expect(find.text('I am a'), findsNothing);
  });

  testWidgets(
      'finishing without choosing asks for the answer rather than '
      'guessing a side of the product', (tester) async {
    await pump(tester);

    await tester.enterText(find.byType(TextFormField).first, 'Rahul');
    await tester.pump();
    await tester.tap(find.text('Continue'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(
      find.textContaining('choose whether you are male or female'),
      findsOneWidget,
    );
  });
}
