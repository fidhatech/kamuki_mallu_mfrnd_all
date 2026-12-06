import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../motion/theme_reveal.dart';
import 'app_colors.dart';

/// Light, dark, or whatever the phone is set to — the person's choice, kept
/// on the device across sign-outs (it's a display preference, not an account
/// setting).
///
/// The palette in [AppColors] reads one flag, so a change flips the flag and
/// rebuilds the whole app once. "System" also follows the phone live: switch
/// Android to dark with the app open and it follows on the spot.
class ThemeController extends GetxController with WidgetsBindingObserver {
  static const _key = 'theme_mode';

  final Rx<ThemeMode> mode = ThemeMode.system.obs;

  /// Reads the saved choice before the first frame, so a dark-mode user never
  /// sees a flash of the light palette on launch.
  Future<void> load() async {
    try {
      final saved = (await SharedPreferences.getInstance()).getString(_key);
      mode.value = ThemeMode.values.firstWhere((m) => m.name == saved, orElse: () => ThemeMode.system);
    } catch (_) {
      // Unreadable prefs: fall back to the system setting.
    }
    _apply(rebuild: false);
  }

  @override
  void onInit() {
    super.onInit();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void onClose() {
    WidgetsBinding.instance.removeObserver(this);
    super.onClose();
  }

  @override
  void didChangePlatformBrightness() {
    if (mode.value == ThemeMode.system && _isDark != AppColors.dark) ThemeReveal.run(null, _apply);
  }

  /// [origin] is where the finger was, so the new palette spreads from there.
  Future<void> set(ThemeMode next, {Offset? origin}) async {
    if (next == mode.value) return;
    final before = _isDark;
    mode.value = next;
    // "System" may resolve to the palette already showing — then there's
    // nothing to reveal, only the choice to remember.
    if (_isDark != before) {
      await ThemeReveal.run(origin, _apply);
    } else {
      _apply();
    }
    try {
      await (await SharedPreferences.getInstance()).setString(_key, next.name);
    } catch (_) {}
  }

  bool get _isDark => switch (mode.value) {
        ThemeMode.dark => true,
        ThemeMode.light => false,
        ThemeMode.system => WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark,
      };

  void _apply({bool rebuild = true}) {
    final dark = _isDark;
    final changed = dark != AppColors.dark;
    AppColors.dark = dark;
    SystemChrome.setSystemUIOverlayStyle(SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: dark ? Brightness.light : Brightness.dark,
      statusBarBrightness: dark ? Brightness.dark : Brightness.light,
      systemNavigationBarColor: AppColors.background,
      systemNavigationBarIconBrightness: dark ? Brightness.light : Brightness.dark,
    ));
    // Every token is a getter, so one full rebuild repaints every screen,
    // including the ones under the current route.
    if (rebuild && changed) Get.forceAppUpdate();
  }
}
