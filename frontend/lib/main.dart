import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';

import 'core/di/app_binding.dart';
import 'core/constants/app_branding.dart';
import 'core/theme/app_colors.dart';
import 'views/splash/splash_view.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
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
      home: const SplashView(),
    );
  }

  ThemeData get _theme => ThemeData(
        useMaterial3: true,
        scaffoldBackgroundColor: AppColors.background,
        colorScheme: ColorScheme.fromSeed(
          seedColor: AppColors.rose,
          primary: AppColors.rose,
        ),
        fontFamily: 'Roboto',
        splashColor: AppColors.rose.withOpacity(0.1),
        highlightColor: Colors.transparent,
      );
}
