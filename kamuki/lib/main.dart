import 'package:flutter/material.dart';
import 'package:get/get.dart';

import 'core/analytics/meta_app_events_service.dart';
import 'core/di/app_binding.dart';
import 'core/motion/fade_through.dart';
import 'core/motion/theme_reveal.dart';
import 'core/constants/app_branding.dart';
import 'core/notifications/push_service.dart';
import 'core/theme/app_colors.dart';
import 'core/theme/app_text_styles.dart';
import 'core/theme/theme_controller.dart';
import 'views/splash/splash_view.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Before runApp: registers FCM's background handler, and reads which
  // notification (if any) cold-started the app so the shell can open it.
  await PushService.instance.init();
  // Install / app-open attribution for Meta ads. Never throws.
  await MetaAppEventsService.init();
  await MetaAppEventsService.logAppOpened();
  // Before the first frame, so the saved theme is the one that paints.
  await Get.put(ThemeController(), permanent: true).load();
  runApp(const KamukiApp());
}

class KamukiApp extends StatelessWidget {
  const KamukiApp({super.key});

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
      builder: (context, child) => ThemeReveal(child: child ?? const SizedBox()),
      home: const SplashView(),
    );
  }

  static const double _radius = 16;
  static final _shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(_radius));

  ThemeData get _theme => ThemeData(
        useMaterial3: true,
        brightness: AppColors.dark ? Brightness.dark : Brightness.light,
        scaffoldBackgroundColor: AppColors.background,
        colorScheme: ColorScheme.fromSeed(
          seedColor: AppColors.brand,
          brightness: AppColors.dark ? Brightness.dark : Brightness.light,
          primary: AppColors.rose,
          onPrimary: Colors.white,
          surface: AppColors.surface,
          onSurface: AppColors.textPrimary,
          error: AppColors.error,
        ),
        appBarTheme: AppBarTheme(
          backgroundColor: AppColors.background,
          foregroundColor: AppColors.textPrimary,
          surfaceTintColor: Colors.transparent,
        ),
        bottomSheetTheme: BottomSheetThemeData(backgroundColor: AppColors.surface, surfaceTintColor: Colors.transparent),
        dialogTheme: DialogThemeData(backgroundColor: AppColors.surface, surfaceTintColor: Colors.transparent),
        dividerColor: AppColors.divider,
        // KAMUKI shapes: soft 16px corners on every stock control, so
        // anything not hand-styled still reads as KAMUKI.
        cardTheme: CardThemeData(
          color: AppColors.surface,
          surfaceTintColor: Colors.transparent,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(_radius)),
        ),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: AppColors.field,
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(_radius), borderSide: BorderSide(color: AppColors.fieldBorder)),
          enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(_radius), borderSide: BorderSide(color: AppColors.fieldBorder)),
          focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(_radius), borderSide: const BorderSide(color: AppColors.brand, width: 1.6)),
        ),
        filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(shape: _shape)),
        elevatedButtonTheme: ElevatedButtonThemeData(style: ElevatedButton.styleFrom(shape: _shape)),
        outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(shape: _shape)),
        textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: AppColors.roseText, shape: _shape)),
        chipTheme: ChipThemeData(shape: _shape, side: BorderSide(color: AppColors.fieldBorder)),
        snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, shape: _shape),
        progressIndicatorTheme: const ProgressIndicatorThemeData(color: AppColors.brand),
        // Every Text without an explicit family renders in Nunito (bundled —
        // see pubspec.yaml).
        fontFamily: AppTextStyles.sans,
        splashColor: AppColors.rose.withOpacity(0.08),
        highlightColor: Colors.transparent,
      );
}
