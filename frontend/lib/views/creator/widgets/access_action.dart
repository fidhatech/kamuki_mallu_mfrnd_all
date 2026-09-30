import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/utils/billing_units.dart';
import '../../../data/models/creator_model.dart';

/// What a verdict means for one control on screen.
///
/// Rendering is a **switch on `reason`**, never a chain of our own checks. The
/// server evaluates the five reasons in a fixed order and reports only the
/// first failure, and that ordering is a product rule rather than an
/// implementation detail: a blocked user with an empty wallet is told
/// `blocked`, and we must not sell credits to someone who cannot use them.
class AccessAction {
  const AccessAction({
    required this.label,
    required this.kind,
    this.enabled = true,
    this.helper,
  });

  final String label;
  final AccessActionKind kind;
  final bool enabled;

  /// A short line under the button explaining a refusal.
  final String? helper;

  static AccessAction forVerdict(
    AccessVerdict verdict, {
    required String feature,
    required String verb,
    // Seconds one price buys: rates are per block, and a block can be 10
    // seconds or an hour, so "/min" would misstate it.
    int blockSeconds = 60,
  }) {
    final unit = perBlock(blockSeconds);
    if (verdict.allowed) {
      final rate = verdict.rate ?? 0;
      return AccessAction(
        label: rate <= 0 ? '$verb · Free' : '$verb · $rate/$unit',
        kind: AccessActionKind.proceed,
      );
    }
    switch (verdict.reason) {
      case AccessReason.subscriptionRequired:
        return const AccessAction(
          label: 'Subscribe to unlock',
          kind: AccessActionKind.subscribe,
          helper: 'This creator keeps it for subscribers.',
        );
      case AccessReason.insufficientBalance:
        final rate = verdict.rate ?? 0;
        return AccessAction(
          label: 'Top up · $rate/$unit',
          kind: AccessActionKind.topUp,
          helper: 'You need at least $rate coins to start.',
        );
      case AccessReason.creatorUnavailable:
        return const AccessAction(
          label: 'Unavailable',
          kind: AccessActionKind.none,
          enabled: false,
          helper: 'Not available right now.',
        );
      case AccessReason.blocked:
        // The screen navigates away rather than rendering this.
        return const AccessAction(
          label: 'Unavailable',
          kind: AccessActionKind.leave,
          enabled: false,
        );
      case AccessReason.unknown:
      case null:
        return const AccessAction(
          label: 'Unavailable',
          kind: AccessActionKind.none,
          enabled: false,
          helper: 'Not available right now.',
        );
    }
  }
}

enum AccessActionKind { proceed, subscribe, topUp, leave, none }

/// One of the three action buttons on a creator profile.
class AccessButton extends StatelessWidget {
  const AccessButton({
    super.key,
    required this.icon,
    required this.action,
    required this.onTap,
    this.primary = false,
  });

  final IconData icon;
  final AccessAction action;
  final VoidCallback onTap;
  final bool primary;

  @override
  Widget build(BuildContext context) {
    final proceed = action.kind == AccessActionKind.proceed;
    final disabled = !action.enabled;

    final background = disabled
        ? AppColors.field
        : proceed
            ? (primary ? null : AppColors.rose.withOpacity(0.1))
            : AppColors.field;
    final foreground = disabled
        ? AppColors.textSecondary
        : proceed
            ? (primary ? Colors.white : AppColors.rose)
            : AppColors.textPrimary;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        GestureDetector(
          onTap: disabled ? null : onTap,
          child: Container(
            padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 10),
            decoration: BoxDecoration(
              color: background,
              gradient: proceed && primary ? AppColors.brandGradient : null,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Column(
              children: [
                Icon(_iconFor(icon), color: foreground, size: 20),
                const SizedBox(height: 6),
                Text(
                  action.label,
                  textAlign: TextAlign.center,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: foreground,
                    fontWeight: FontWeight.w700,
                    fontSize: 12.5,
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  /// A refused action shows what would fix it, not what it was going to be.
  IconData _iconFor(IconData original) {
    switch (action.kind) {
      case AccessActionKind.subscribe:
        return Icons.lock_rounded;
      case AccessActionKind.topUp:
        return Icons.add_card_rounded;
      case AccessActionKind.none:
      case AccessActionKind.leave:
        return Icons.block_rounded;
      case AccessActionKind.proceed:
        return original;
    }
  }
}
