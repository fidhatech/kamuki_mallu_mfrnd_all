import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/motion/blur_fade.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/brand_logo.dart';

/// The one layout every sign-in and onboarding step uses: calm paper, the mark
/// small in the corner, one serif title, the form, and the primary action
/// pinned at the bottom just above the keyboard.
///
/// It replaces the old gradient backdrop + floating card, whose header slid
/// under the card, whose trust pill peeked out behind it, and whose button sat
/// far from its field. Here nothing overlaps: the body scrolls, the footer
/// rides the keyboard, and each step's content comes into focus in one short
/// stagger while the page change itself is the app-wide fade-through.
class AuthScaffold extends StatelessWidget {
  const AuthScaffold({
    super.key,
    required this.title,
    this.subtitle,
    required this.child,
    this.footer,
    this.showBack = false,
    this.onBack,
    this.step,
    this.hero,
  });

  /// What back does — the top-bar arrow and the system back gesture alike.
  /// Null means a plain pop.
  final VoidCallback? onBack;

  /// An optional centrepiece above the title (the phone step's emblem). Folds
  /// away while the keyboard is up, so the field never has to fight it.
  final Widget? hero;

  final String title;

  /// A plain string, or null for none.
  final String? subtitle;
  final Widget child;

  /// The primary action. Pinned so it stays reachable with the keyboard up.
  final Widget? footer;
  final bool showBack;

  /// "Step 2 of 4" style progress for multi-step onboarding, as (current, total).
  final (int, int)? step;

  @override
  Widget build(BuildContext context) {
    final keyboard = MediaQuery.of(context).viewInsets.bottom > 0;
    final scaffold = _buildScaffold(context, keyboard);
    final back = onBack;
    if (back == null) return scaffold;
    // The system back gesture must agree with the arrow, so it is routed
    // through the same callback instead of popping the route directly.
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) back();
      },
      child: scaffold,
    );
  }

  Widget _buildScaffold(BuildContext context, bool keyboard) {
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.dark,
        statusBarBrightness: Brightness.light,
        systemNavigationBarColor: AppColors.background,
        systemNavigationBarIconBrightness: Brightness.dark,
      ),
      child: Scaffold(
        backgroundColor: AppColors.background,
        body: SafeArea(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _TopBar(
                showBack: showBack,
                onBack: onBack,
                step: step,
                showMark: hero == null || keyboard,
              ),
              if (hero != null)
                AnimatedSize(
                  duration: const Duration(milliseconds: 320),
                  curve: const Cubic(0.16, 1, 0.3, 1),
                  child: AnimatedOpacity(
                    duration: const Duration(milliseconds: 200),
                    opacity: keyboard ? 0 : 1,
                    child: keyboard ? const SizedBox(width: double.infinity) : Center(child: hero),
                  ),
                ),
              Expanded(
                child: SingleChildScrollView(
                  keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                  padding: const EdgeInsets.fromLTRB(24, 20, 24, 24),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      BlurFade(
                        child: Text(title, style: AppTextStyles.heading.copyWith(fontSize: 30, height: 1.15)),
                      ),
                      if (subtitle != null) ...[
                        const SizedBox(height: 10),
                        BlurFade(
                          delay: const Duration(milliseconds: 60),
                          child: Text(subtitle!, style: AppTextStyles.subheading),
                        ),
                      ],
                      const SizedBox(height: 28),
                      BlurFade(delay: const Duration(milliseconds: 120), child: child),
                    ],
                  ),
                ),
              ),
              if (footer != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
                  child: BlurFade(delay: const Duration(milliseconds: 180), child: footer!),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TopBar extends StatelessWidget {
  const _TopBar({
    required this.showBack,
    required this.onBack,
    required this.step,
    required this.showMark,
  });

  final bool showBack;
  final VoidCallback? onBack;
  final (int, int)? step;

  /// Off while a [AuthScaffold.hero] is already showing the mark.
  final bool showMark;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 56,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(
          children: [
            if (showBack)
              IconButton(
                onPressed: onBack ?? () => Navigator.of(context).maybePop(),
                icon: const Icon(Icons.arrow_back_rounded),
                color: AppColors.textPrimary,
                tooltip: 'Back',
              )
            else
              const SizedBox(width: 12),
            AnimatedOpacity(
              duration: const Duration(milliseconds: 200),
              opacity: showMark ? 1 : 0,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  BrandLogo(size: 32),
                  SizedBox(width: 8),
                  BrandWordmark(fontSize: 19, color: AppColors.textPrimary),
                ],
              ),
            ),
            const Spacer(),
            if (step != null)
              Padding(
                padding: const EdgeInsets.only(right: 12),
                child: _StepDots(current: step!.$1, total: step!.$2),
              ),
          ],
        ),
      ),
    );
  }
}

/// Onboarding progress as a row of short bars — the current one longer and rose.
class _StepDots extends StatelessWidget {
  const _StepDots({required this.current, required this.total});

  final int current;
  final int total;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Step $current of $total',
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 1; i <= total; i++)
            AnimatedContainer(
              duration: const Duration(milliseconds: 300),
              margin: const EdgeInsets.only(left: 4),
              height: 4,
              width: i == current ? 18 : 6,
              decoration: BoxDecoration(
                color: i <= current ? AppColors.rose : AppColors.fieldBorder,
                borderRadius: BorderRadius.circular(4),
              ),
            ),
        ],
      ),
    );
  }
}
