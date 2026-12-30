// Smoke test: the app boots to the branded splash, then routes to the single
// sign-in entry point when there is no stored session.

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:fidha_dating_app/main.dart';

void main() {
  const secureStorage =
      MethodChannel('plugins.it_nomads.com/flutter_secure_storage');

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    // The Keychain / EncryptedSharedPreferences plugin has no implementation
    // under `flutter test`, and its calls otherwise never complete.
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(secureStorage, (call) async => null);
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(secureStorage, null);
  });

  testWidgets('App launches and shows the MalluFriend wordmark',
      (tester) async {
    await tester.pumpWidget(const MalluFriendApp());

    // The wordmark is two-tone, so it is a Text.rich rather than plain data.
    expect(find.text('MalluFriend', findRichText: true), findsOneWidget);

    // Fire the splash routing timer and settle onto the phone screen so no
    // timers remain pending at teardown. With no stored token and no pending
    // challenge, sign-in starts at the one entry point there is.
    await tester.pump(const Duration(milliseconds: 1700));
    await tester.pump(const Duration(milliseconds: 600));
    await tester.pump(const Duration(milliseconds: 600));

    expect(find.text('Enter your number'), findsOneWidget);
  });
}
