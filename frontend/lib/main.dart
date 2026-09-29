import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';

import 'core/di/app_binding.dart';
import 'core/motion/fade_through.dart';
import 'core/constants/app_branding.dart';
import 'core/notifications/push_service.dart';
import 'core/theme/app_colors.dart';
import 'core/theme/app_text_styles.dart';
import 'views/splash/splash_view.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Before runApp: registers FCM's background handler, and reads which
  // notification (if any) cold-started the app so the shell can open it.
  await PushService.instance.init();
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(statusBarColor: Colors.transparent),
  );
  runApp(const MalluFriendApp());
}

class MalluFriendApp extends StatelessWidget {
  const MalluFriendApp({super.key});

  @override
  Widget build(BuildContext context) {
    return GetMaterialApp(
      title: AppBranding.appName,
      debugShowCheckedModeBanner: false,
      initialBinding: AppBinding(),
      theme: _theme,
      // Every navigation that doesn't name its own transition fades through.
      customTransition: FadeThroughTransition(),
      transitionDuration: const Duration(milliseconds: 420),
      home: const SplashView(),
    );
  }

  ThemeData get _theme => ThemeData(
        useMaterial3: true,
        scaffoldBackgroundColor: AppColors.background,
        colorScheme: ColorScheme.fromSeed(
          seedColor: AppColors.brand,
          primary: AppColors.rose,
          surface: AppColors.surface,
          error: AppColors.error,
        ),
        // Every Text without an explicit family renders in Plex Sans, the
        // console's UI face (bundled — see pubspec.yaml).
        fontFamily: AppTextStyles.sans,
        splashColor: AppColors.rose.withOpacity(0.08),
        highlightColor: Colors.transparent,
      );
}
