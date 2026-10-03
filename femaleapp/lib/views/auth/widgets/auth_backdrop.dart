import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/motion/particles.dart';
import '../../../core/theme/app_colors.dart';

/// The full-bleed brand background shared by the splash and every auth
/// screen — the admin console's sign-in panel, ported: a radial glow of the
/// logo's rose, falling through deep rose into the silhouette ink, with pale
/// petals drifting up through it.
///
/// Radial gradients and one particle painter, no blur filters: this paints
/// every frame behind a form, and a real blur costs far more than it's worth
/// on a low-end phone.
class AuthBackdrop extends StatelessWidget {
  const AuthBackdrop({super.key, this.focus = const Alignment(0, -0.45)});

  /// Where the rose glow is brightest — over the logo on the splash, over the
  /// header on the auth screens.
  final Alignment focus;

  @override
  Widget build(BuildContext context) {
    // Deep colour runs under the status bar, so its icons have to be light.
    // Annotated here rather than globally: the signed-in screens are light and
    // need the dark set back.
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: const SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.light,
        statusBarBrightness: Brightness.dark,
        systemNavigationBarColor: AppColors.violet,
      ),
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: RadialGradient(
            center: focus,
            radius: 1.25,
            colors: const [Color(0xFFDA1F56), AppColors.plum, AppColors.violet],
            stops: const [0.0, 0.52, 1.0],
          ),
        ),
        child: const DriftingParticles(),
      ),
    );
  }
}
