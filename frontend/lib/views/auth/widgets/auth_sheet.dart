import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';

/// The card every auth screen floats over the gradient backdrop.
///
/// Rounded on all four corners and inset from the screen edges so the
/// gradient stays visible around it, with a hairline highlight and a deep soft
/// shadow to lift it off the background. The card itself rises clear of the
/// keyboard and its content scrolls inside it.
class AuthSheet extends StatelessWidget {
  const AuthSheet({
    super.key,
    required this.child,
    this.footer,
    this.maxHeightFactor = 0.74,
    this.headerReserve = 200,
  });

  final Widget child;

  /// Pinned to the bottom of the card, outside the scroll area. The primary
  /// action goes here: on a short screen with the keyboard up there is not
  /// enough room for the whole form, and a call to action the user has to
  /// scroll to find is a call to action they miss.
  final Widget? footer;

  /// Cap on the card's height as a fraction of the screen, so a long form
  /// scrolls inside it instead of swallowing the brand header.
  final double maxHeightFactor;

  /// Vertical space kept for [AuthHeader] above the card while the keyboard is
  /// down. Without it a tall form grows until the brand block disappears
  /// underneath — which is exactly what a 360x640 screen does.
  final double headerReserve;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final insets = media.viewInsets.bottom;
    final safeBottom = media.padding.bottom;
    final screen = media.size.height;

    // Whichever is smaller: the design cap, or what is actually left on screen
    // once the status bar, the keyboard and the header have taken their share.
    // With the keyboard up the header is behind the card anyway, so the form
    // gets that space back.
    final available = screen -
        insets -
        media.padding.top -
        24 -
        (insets > 0 ? 0 : headerReserve);
    final maxHeight = screen * maxHeightFactor < available
        ? screen * maxHeightFactor
        : available;

    return Padding(
      // The card floats, so the whole thing moves for the keyboard — not just
      // its content.
      padding: EdgeInsets.fromLTRB(14, 0, 14, insets + (insets > 0 ? 10 : 14)),
      child: Container(
        width: double.infinity,
        constraints: BoxConstraints(maxHeight: maxHeight),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(34),
          border: Border.all(color: Colors.white.withOpacity(0.6), width: 1),
          boxShadow: [
            BoxShadow(
              color: const Color(0xFF3A0E2A).withOpacity(0.28),
              blurRadius: 40,
              spreadRadius: -6,
              offset: const Offset(0, 18),
            ),
          ],
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(33),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Flexible(
                child: Stack(
                  children: [
                    SingleChildScrollView(
                      padding: EdgeInsets.fromLTRB(
                        22,
                        20,
                        22,
                        // Clears the fade band below, so the last line of
                        // copy is never washed out by it — the fade is for
                        // content the footer actually cuts off.
                        footer == null ? _bottomPad(insets, safeBottom) : 30,
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Center(
                            child: Container(
                              height: 4,
                              width: 42,
                              decoration: BoxDecoration(
                                color: AppColors.divider,
                                borderRadius: BorderRadius.circular(4),
                              ),
                            ),
                          ),
                          const SizedBox(height: 20),
                          child,
                        ],
                      ),
                    ),
                    // Fades whatever the pinned footer cuts off, so a form
                    // that has more below reads as scrollable rather than as
                    // a chopped-off row. Invisible when nothing reaches it:
                    // the fade runs to the card's own colour.
                    if (footer != null)
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        height: 26,
                        child: IgnorePointer(
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              gradient: LinearGradient(
                                begin: Alignment.topCenter,
                                end: Alignment.bottomCenter,
                                colors: [
                                  AppColors.surface.withOpacity(0),
                                  AppColors.surface,
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              if (footer != null)
                Padding(
                  padding: EdgeInsets.fromLTRB(
                    22,
                    14,
                    22,
                    _bottomPad(insets, safeBottom),
                  ),
                  child: footer,
                ),
            ],
          ),
        ),
      ),
    );
  }

  /// The card already clears the keyboard and the home indicator, so this is
  /// breathing space rather than an inset — just a touch more when the
  /// keyboard is down and the card sits near the bottom of the screen.
  double _bottomPad(double insets, double safeBottom) =>
      insets == 0 && safeBottom > 0 ? 26 : 22;
}
