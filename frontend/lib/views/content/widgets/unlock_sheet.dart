import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/gradient_button.dart';
import '../../../data/models/content_model.dart';

/// Buying a single `paid` post.
///
/// The copy does a specific job here: a `timed` unlock expires and can be
/// bought again, and to a user that is indistinguishable from a subscription
/// lapse. Someone who pays twice for the same photo without understanding why
/// will treat it as being charged twice for the same thing — so the price is
/// labelled as what it buys ("48-hour access"), not as a bare number.
class UnlockSheet extends StatelessWidget {
  const UnlockSheet({
    super.key,
    required this.post,
    required this.balance,
    required this.onUnlock,
    required this.onTopUp,
    this.busy = false,
  });

  final ContentPost post;
  final int balance;
  final VoidCallback onUnlock;
  final VoidCallback onTopUp;
  final bool busy;

  static Future<void> show(
    BuildContext context, {
    required ContentPost post,
    required int balance,
    required VoidCallback onUnlock,
    required VoidCallback onTopUp,
  }) =>
      showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => UnlockSheet(
          post: post,
          balance: balance,
          onUnlock: onUnlock,
          onTopUp: onTopUp,
        ),
      );

  int get _price => post.priceCredits ?? 0;
  bool get _canAfford => balance >= _price;

  @override
  Widget build(BuildContext context) {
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
          Text('Unlock this post', style: AppTextStyles.heading),
          const SizedBox(height: 6),
          Text(
            post.mediaCount == 1
                ? '1 item · ${post.priceLabel}'
                : '${post.mediaCount} items · ${post.priceLabel}',
            style: AppTextStyles.subheading,
          ),
          const SizedBox(height: 18),
          if (post.isTimed)
            _Note(
              icon: Icons.timer_outlined,
              title: 'Time-limited access',
              body:
                  'You get ${post.unlockDurationHours} hours. After that it '
                  'locks again and can be bought once more — it is not a '
                  'permanent purchase.',
            )
          else
            const _Note(
              icon: Icons.lock_open_rounded,
              title: 'Yours to keep',
              body:
                  'This unlock does not expire. If the creator raises the '
                  'price later, what you paid today does not change.',
            ),
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: AppColors.field,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(
              children: [
                const Icon(Icons.account_balance_wallet_rounded,
                    size: 18, color: AppColors.textSecondary),
                const SizedBox(width: 10),
                Expanded(
                  child: Text('Balance: $balance credits',
                      style: AppTextStyles.body),
                ),
                Text(
                  '−$_price',
                  style: TextStyle(
                    color: _canAfford ? AppColors.textPrimary : AppColors.error,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 20),
          GradientButton(
            label: _canAfford ? 'Unlock · $_price credits' : 'Top up credits',
            loading: busy,
            onPressed: _canAfford ? onUnlock : onTopUp,
          ),
          const SizedBox(height: 12),
          Text(
            'A subscription does not include individually-priced posts.',
            style: AppTextStyles.caption,
          ),
        ],
      ),
    );
  }
}

class _Note extends StatelessWidget {
  const _Note({required this.icon, required this.title, required this.body});

  final IconData icon;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) => Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            height: 38,
            width: 38,
            decoration: BoxDecoration(
              color: AppColors.rose.withOpacity(0.1),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, size: 18, color: AppColors.rose),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                const SizedBox(height: 3),
                Text(body, style: AppTextStyles.caption),
              ],
            ),
          ),
        ],
      );
}
