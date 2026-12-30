// The auth screens compose a fixed brand header against a card that grows
// with its form, and the two have to share one screen. These pump them at the
// device sizes that squeeze hardest — a 320x568 phone, and any phone with the
// keyboard up — so an overflow or a call to action pushed off-screen fails
// here rather than on someone's handset.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:fidha_dating_app/core/di/app_binding.dart';
import 'package:fidha_dating_app/views/auth/complete_profile_view.dart';
import 'package:fidha_dating_app/views/auth/otp_view.dart';
import 'package:fidha_dating_app/views/auth/phone_view.dart';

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

  // width, height, label
  const sizes = <(double, double, String)>[
    (320, 568, 'iPhone SE 1st gen'),
    (360, 640, 'small Android'),
    (390, 844, 'iPhone 14'),
    (430, 932, 'iPhone 15 Pro Max'),
  ];

  for (final (w, h, label) in sizes) {
    for (final keyboard in [0.0, 336.0]) {
      testWidgets('$label ${keyboard > 0 ? "keyboard up" : "keyboard down"}',
          (tester) async {
        tester.view.physicalSize = Size(w, h);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(tester.view.reset);

        await tester.pumpWidget(
          GetMaterialApp(
            home: MediaQuery(
              data: MediaQueryData(
                size: Size(w, h),
                padding: const EdgeInsets.only(top: 44, bottom: 34),
                viewInsets: EdgeInsets.only(bottom: keyboard),
              ),
              child: const PhoneView(),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 300));

        expect(tester.takeException(), isNull);
        expect(find.text('Enter your number'), findsOneWidget);
        expect(find.text('Continue'), findsOneWidget);

        // The CTA has to be inside the visible screen, not pushed under the
        // keyboard or off the bottom.
        final button = tester.getRect(find.text('Continue'));
        expect(button.bottom, lessThan(h - keyboard),
            reason: 'Continue button is hidden behind the keyboard');
        expect(button.top, greaterThan(0));
      });
    }
  }

  // The other two auth screens share the reworked header and card.
  for (final (w, h, label) in sizes) {
    for (final keyboard in [0.0, 336.0]) {
      testWidgets(
          'code + profile screens fit $label '
          '${keyboard > 0 ? "keyboard up" : "keyboard down"}', (tester) async {
        tester.view.physicalSize = Size(w, h);
        tester.view.devicePixelRatio = 1.0;
        addTearDown(tester.view.reset);

        for (final screen in <Widget>[
          const OtpView(),
          const CompleteProfileView(),
        ]) {
          await tester.pumpWidget(
            GetMaterialApp(
              home: MediaQuery(
                data: MediaQueryData(
                  size: Size(w, h),
                  padding: const EdgeInsets.only(top: 44, bottom: 34),
                  viewInsets: EdgeInsets.only(bottom: keyboard),
                ),
                child: screen,
              ),
            ),
          );
          await tester.pump(const Duration(milliseconds: 300));
          expect(tester.takeException(), isNull, reason: '$screen at $label');
        }
      });
    }
  }
}
