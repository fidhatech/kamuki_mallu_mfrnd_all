import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/call_controller.dart';
import '../../controllers/otp_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/constants/app_branding.dart';
import '../../core/motion/blur_fade.dart';
import '../../core/motion/orbit.dart';
import '../../core/notifications/push_service.dart';
import '../../core/widgets/brand_logo.dart';
import '../auth/widgets/auth_backdrop.dart';
import '../auth/onboarding_router.dart';
import '../auth/otp_view.dart';
import '../auth/phone_view.dart';

/// Branded launch screen. Restores any saved session, plays a short intro
/// animation, then routes to the home shell or the login screen.
class SplashView extends StatefulWidget {
  const SplashView({super.key});

  @override
  State<SplashView> createState() => _SplashViewState();
}

class _SplashViewState extends State<SplashView> {
  @override
  void initState() {
    super.initState();
    // On first open, ask for notifications up front (calls ring through
    // them). Never awaited: routing must not wait on the person's answer.
    PushService.instance.requestLaunchPermissions();
    _startup();
  }

  Future<void> _startup() async {
    final auth = Get.find<AuthController>();
    // Run the session restore and the intro animation together, then route
    // once both have settled. bootstrap() checks the stored token against
    // GET /api/auth/me rather than trusting it — only the server knows
    // whether it is still good.
    final results = await Future.wait([
      auth.bootstrap(),
      Future<bool>.delayed(const Duration(milliseconds: 1600), () => false),
    ]);
    if (!mounted) return;

    if (results.first) {
      // A session restored fine, but that says nothing about whether the
      // onboarding wizard was ever finished — an app killed mid-wizard
      // resumes it here rather than dropping the user into a half-set-up
      // home shell.
      final destination = await OnboardingRouter.resume(auth.user.value!);
      if (!mounted) return;
      _go(destination);
      return;
    }

    // Signed out. If a sign-in was already in progress when the OS killed the
    // app, pick it back up on the code screen — making the user request a new
    // code would spend one of the five they get per hour.
    final otp = Get.find<OtpController>();
    otp.loadChannels();
    final pending = await otp.restorePendingChallenge();
    if (!mounted) return;
    _go(pending ? const OtpView() : const PhoneView());
  }

  /// Replaces the WHOLE stack, then puts a live call back on top.
  ///
  /// The session restore connects the socket, and a call answered from the
  /// lock screen (or any ring replayed to the fresh socket) pushes the call
  /// screen over this splash before it routes. `Get.off` replaced only the top
  /// route — the call screen — leaving the call running with no screen and
  /// the splash stranded underneath. The transition is the app-wide
  /// fade-through (main.dart).
  void _go(Widget destination) {
    Get.offAll(() => destination);
    Get.find<CallController>().reopenCallViewIfActive();
  }

  @override
  Widget build(BuildContext context) {
    // The one loud screen in the app: the console's sign-in panel at full
    // size — the emblem on its paper disc orbited by a call,
    // a chat and a heart, petals drifting up, and the name coming into focus under it.
    return Scaffold(
      backgroundColor: AppColors.violet,
      body: Stack(
        children: [
          const Positioned.fill(child: AuthBackdrop(focus: Alignment(0, -0.2))),
          SafeArea(
            child: SizedBox(
              width: double.infinity,
              child: Column(
                children: [
                  const Spacer(flex: 5),
                  const BlurFade(
                    duration: Duration(milliseconds: 700),
                    offset: 16,
                    child: OrbitingMark(
                      width: 320,
                      chipSize: 42,
                      onDark: true,
                      child: BrandLogo(size: 150, onBrand: true),
                    ),
                  ),
                  const SizedBox(height: 44),
                  const BlurFade(
                    delay: Duration(milliseconds: 180),
                    child: BrandWordmark(fontSize: 40),
                  ),
                  const SizedBox(height: 10),
                  BlurFade(
                    delay: const Duration(milliseconds: 300),
                    child: Text(
                      AppBranding.tagline,
                      style: AppTextStyles.subheading.copyWith(
                        fontSize: 15.5,
                        color: Colors.white.withValues(alpha: 0.78),
                      ),
                    ),
                  ),
                  const Spacer(flex: 6),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
