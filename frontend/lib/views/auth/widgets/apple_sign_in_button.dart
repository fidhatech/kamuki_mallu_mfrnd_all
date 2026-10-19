import 'package:flutter/material.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';

import '../../../core/theme/app_colors.dart';

/// "Continue with Apple" — Apple's own button (its artwork and wording are
/// what review expects), sized to match [GoogleSignInButton]. Black on the
/// light theme, white on the dark one, as Apple's guidelines ask.
class AppleSignInButton extends StatelessWidget {
  const AppleSignInButton({
    super.key,
    required this.onPressed,
    this.loading = false,
  });

  final VoidCallback? onPressed;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    final style = AppColors.dark
        ? SignInWithAppleButtonStyle.white
        : SignInWithAppleButtonStyle.black;
    return Stack(
      alignment: Alignment.center,
      children: [
        Opacity(
          opacity: onPressed == null && !loading ? 0.55 : 1,
          child: SignInWithAppleButton(
            text: 'Continue with Apple',
            height: 56,
            style: style,
            borderRadius: BorderRadius.circular(16),
            onPressed: loading ? null : onPressed,
          ),
        ),
        if (loading)
          SizedBox(
            width: 22,
            height: 22,
            child: CircularProgressIndicator(
              strokeWidth: 2.4,
              color: AppColors.dark ? Colors.black : Colors.white,
            ),
          ),
      ],
    );
  }
}
