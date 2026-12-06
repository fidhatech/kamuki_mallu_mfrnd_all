// M FRND HOST signup asks neither a gender nor a role: every account made here
// is a female host (`service_provider`). Members sign up on the MalluFriend
// app, so no male option may ever appear on this screen.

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

  testWidgets('it asks no gender and no role', (tester) async {
    await pump(tester);

    expect(find.text('I am'), findsNothing);
    expect(find.text('Male'), findsNothing);
    expect(find.text('Female'), findsNothing);
    expect(find.text('Woman'), findsNothing);
    expect(find.text('Man'), findsNothing);
    expect(find.text('Service provider'), findsNothing);
    expect(find.text('Member'), findsNothing);
  });

  testWidgets('it explains the studio a host gets', (tester) async {
    await pump(tester);

    expect(find.textContaining('studio'), findsOneWidget);
  });
}
