import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/gradient_button.dart';
import '../../../data/models/subscription_model.dart';
import '../../../core/utils/billing_units.dart';

/// The subscribe / manage-subscription sheet.
///
/// Two things it must say out loud, because users assume the opposite of both:
/// a subscription unlocks `subscribers` posts but **not** individually-priced
/// `paid` posts, and cancelling gives no refund and no immediate cut-off —
/// access runs to the end of the paid period.
class SubscribeSheet extends StatelessWidget {
  const SubscribeSheet({
    super.key,
    required this.creatorName,
    required this.weeklyPrice,
    this.periodDays = 7,
    required this.balance,
    this.subscription,
    required this.onSubscribe,
    required this.onCancel,
    required this.onRenew,
    required this.onTopUp,
  });

  final String creatorName;
  final int weeklyPrice;

  /// Days one payment buys (admin-set; a week by default).
  final int periodDays;
  final int balance;
  final SubscriptionModel? subscription;
  final VoidCallback onSubscribe;
  final VoidCallback onCancel;
  final VoidCallback onRenew;
  final VoidCallback onTopUp;

  static Future<void> show(
    BuildContext context, {
    required String creatorName,
    required int weeklyPrice,
    int periodDays = 7,
    required int balance,
    SubscriptionModel? subscription,
    required VoidCallback onSubscribe,
    required VoidCallback onCancel,
    required VoidCallback onRenew,
    required VoidCallback onTopUp,
  }) =>
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => SubscribeSheet(
          creatorName: creatorName,
          weeklyPrice: weeklyPrice,
          periodDays: periodDays,
          balance: balance,
          subscription: subscription,
          onSubscribe: onSubscribe,
          onCancel: onCancel,
          onRenew: onRenew,
          onTopUp: onTopUp,
        ),
      );

  bool get _isFree => weeklyPrice <= 0;
  bool get _canAfford => _isFree || balance >= weeklyPrice;

  @override
  Widget build(BuildContext context) {
    final sub = subscription;
    final active = sub?.active ?? false;

    return Container(
      padding: const EdgeInsets.fromLTRB(20, 10, 20, 28),
      decoration: const BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(
            child: Container(
              height: 4,
              width: 44,
              margin: const EdgeInsets.only(bottom: 20),
              decoration: BoxDecoration(
                color: AppColors.fieldBorder,
                borderRadius: BorderRadius.circular(4),
              ),
            ),
          ),
          Row(
            children: [
              Container(
                height: 46,
                width: 46,
                decoration: BoxDecoration(
                  gradient: AppColors.brandGradient,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: const Icon(Icons.workspace_premium_rounded,
                    color: Colors.white),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      active
                          ? 'Your subscription'
                          : 'Subscribe to $creatorName',
                      style: AppTextStyles.body
                          .copyWith(fontWeight: FontWeight.w800, fontSize: 17),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      _isFree
                          ? 'Free · every ${periodName(periodDays)}'
                          : '$weeklyPrice coins · ${periodSpan(periodDays)}',
                      style: AppTextStyles.subheading,
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 20),
          if (active && sub != null) _ActiveState(sub: sub) else _Perks(periodDays: periodDays),
          const SizedBox(height: 20),
          if (!active) ...[
            if (!_canAfford)
              _Warning(
                text:
                    'You have $balance coins. This subscription costs $weeklyPrice.',
              ),
            const SizedBox(height: 10),
            GradientButton(
              label: _canAfford
                  ? (_isFree
                      ? 'Subscribe · Free'
                      : 'Subscribe · $weeklyPrice coins')
                  : 'Top up coins',
              onPressed: _canAfford ? onSubscribe : onTopUp,
            ),
          ] else ...[
            if (sub!.inGracePeriod)
              GradientButton(label: 'Renew subscription', onPressed: onRenew)
            else
              OutlinedButton(
                onPressed: () => _confirmCancel(context, sub),
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size.fromHeight(54),
                  side: const BorderSide(color: AppColors.fieldBorder),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(18)),
                ),
                child: const Text('Cancel subscription',
                    style: TextStyle(
                        color: AppColors.textSecondary,
                        fontWeight: FontWeight.w700)),
              ),
          ],
          const SizedBox(height: 14),
          Text(
            'Individually-priced posts are sold separately and are not included '
            'in a subscription.',
            style: AppTextStyles.caption,
          ),
        ],
      ),
    );
  }

  Future<void> _confirmCancel(
      BuildContext context, SubscriptionModel sub) async {
    final until = sub.expiresAt == null
        ? 'the end of the paid period'
        : DateFormat('d MMMM').format(sub.expiresAt!.toLocal());
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Cancel subscription?'),
        content: Text(
          'You\'ll keep access until $until. There is no refund, and nothing '
          'is cut off before then.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Keep it'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Cancel it',
                style: TextStyle(color: AppColors.error)),
          ),
        ],
      ),
    );
    if (confirmed == true) onCancel();
  }
}

class _ActiveState extends StatelessWidget {
  const _ActiveState({required this.sub});
  final SubscriptionModel sub;

  @override
  Widget build(BuildContext context) {
    final expiry = sub.expiresAt;
    final line = expiry == null
        ? 'Active'
        : sub.inGracePeriod
            ? 'Cancelled — access until ${DateFormat('d MMM').format(expiry.toLocal())}'
            : 'Renews manually · ends ${DateFormat('d MMM').format(expiry.toLocal())}';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        children: [
          Icon(
            sub.inGracePeriod
                ? Icons.timelapse_rounded
                : Icons.check_circle_rounded,
            color: sub.inGracePeriod ? AppColors.coral : AppColors.success,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(line,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700, fontSize: 14)),
                const SizedBox(height: 3),
                Text(
                  'Nothing renews on its own — you choose when to pay again.',
                  style: AppTextStyles.caption,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Perks extends StatelessWidget {
  const _Perks({required this.periodDays});
  final int periodDays;

  @override
  Widget build(BuildContext context) => Column(
        children: [
          const _Perk(
            icon: Icons.photo_library_rounded,
            text: 'All subscriber-only photos and videos',
          ),
          const _Perk(
            icon: Icons.videocam_rounded,
            text: 'Any call or chat this creator keeps for subscribers',
          ),
          _Perk(
            icon: Icons.event_repeat_rounded,
            text: 'Access for ${periodSpan(periodDays)}, renew whenever you like',
          ),
        ],
      );
}

class _Perk extends StatelessWidget {
  const _Perk({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Row(
          children: [
            Icon(icon, size: 18, color: AppColors.rose),
            const SizedBox(width: 12),
            Expanded(child: Text(text, style: AppTextStyles.body)),
          ],
        ),
      );
}

class _Warning extends StatelessWidget {
  const _Warning({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: AppColors.error.withOpacity(0.08),
          borderRadius: BorderRadius.circular(14),
        ),
        child: Row(
          children: [
            const Icon(Icons.info_outline_rounded,
                size: 18, color: AppColors.error),
            const SizedBox(width: 10),
            Expanded(
              child: Text(text,
                  style:
                      AppTextStyles.caption.copyWith(color: AppColors.error)),
            ),
          ],
        ),
      );
}
