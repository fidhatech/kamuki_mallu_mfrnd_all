import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/otp_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/constants/app_branding.dart';
import '../../core/widgets/brand_logo.dart';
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

class _SplashViewState extends State<SplashView>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1200),
  )..forward();

  @override
  void initState() {
    super.initState();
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

  void _go(Widget destination) => Get.off(
        () => destination,
        transition: Transition.fadeIn,
        duration: const Duration(milliseconds: 500),
      );

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final fade = CurvedAnimation(parent: _controller, curve: Curves.easeOut);
    final rise = Tween<Offset>(
      begin: const Offset(0, 0.25),
      end: Offset.zero,
    ).animate(CurvedAnimation(parent: _controller, curve: Curves.easeOutBack));

    return Scaffold(
      body: AnnotatedRegion<SystemUiOverlayStyle>(
        value: const SystemUiOverlayStyle(
          statusBarColor: Colors.transparent,
          statusBarIconBrightness: Brightness.light,
          statusBarBrightness: Brightness.dark,
        ),
        child: Container(
          width: double.infinity,
          decoration: const BoxDecoration(gradient: AppColors.auroraGradient),
          child: SafeArea(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Spacer(),
                FadeTransition(
                  opacity: fade,
                  child: SlideTransition(
                    position: rise,
                    child: Column(
                      children: [
                        const BrandLogo(size: 104, onBrand: true),
                        const SizedBox(height: 26),
                        const BrandWordmark(fontSize: 40),
                        const SizedBox(height: 8),
                        Text(
                          AppBranding.splashKicker,
                          style: AppTextStyles.wordmark.copyWith(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 2.6,
                            color: Colors.white.withOpacity(0.75),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const Spacer(),
                FadeTransition(
                  opacity: fade,
                  child: Padding(
                    padding: const EdgeInsets.only(bottom: 36),
                    child: Column(
                      children: [
                        Text(
                          'Real connections start here',
                          style: AppTextStyles.subheading.copyWith(
                            color: Colors.white.withOpacity(0.88),
                          ),
                        ),
                        const SizedBox(height: 20),
                        SizedBox(
                          height: 22,
                          width: 22,
                          child: CircularProgressIndicator(
                            strokeWidth: 2.2,
                            valueColor: AlwaysStoppedAnimation(
                              Colors.white.withOpacity(0.9),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
