import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/wallet_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/wallet_model.dart';
import '../subscriptions/subscriptions_view.dart';
import 'topup_view.dart';

/// The wallet: one balance, one ledger, every stream.
///
/// Credits are a single currency across the whole product — calls, chat,
/// subscriptions and post unlocks all draw on the same balance and all show up
/// in the same ledger, tagged by which part of the app spent them. This is the
/// balance *at rest*; during a live call or chat session the authoritative
/// number is the one pushed on the billing tick, which is why those screens
/// show their own figure rather than reading this one.
class WalletView extends StatefulWidget {
  const WalletView({super.key});

  @override
  State<WalletView> createState() => _WalletViewState();
}

class _WalletViewState extends State<WalletView> {
  final WalletController _wallet = Get.find<WalletController>();

  @override
  void initState() {
    super.initState();
    afterBuild(_wallet.load);
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: _wallet.load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 120),
          // Short content still has to be draggable or the pull never reaches
          // the refresh indicator.
          physics: const AlwaysScrollableScrollPhysics(),
          children: [
            Text('Wallet', style: AppTextStyles.heading),
            const SizedBox(height: 18),
            _BalanceCard(wallet: _wallet),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: _QuickAction(
                    icon: Icons.add_rounded,
                    label: 'Add coins',
                    primary: true,
                    onTap: () => Get.to(() => const TopupView())
                        ?.then((_) => _wallet.load()),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: _QuickAction(
                    icon: Icons.workspace_premium_rounded,
                    label: 'Subscriptions',
                    onTap: () => Get.to(() => const SubscriptionsView()),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 28),
            Row(
              children: [
                Expanded(
                  child: Text('Recent activity',
                      style: AppTextStyles.label.copyWith(fontSize: 15)),
                ),
                Obx(() => _wallet.loading.value
                    ? const SizedBox(
                        height: 16,
                        width: 16,
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: AppColors.rose),
                      )
                    : const SizedBox.shrink()),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              'The 20 most recent entries.',
              style: AppTextStyles.caption,
            ),
            const SizedBox(height: 14),
            _Ledger(wallet: _wallet),
          ],
        ),
      ),
    );
  }
}

class _BalanceCard extends StatelessWidget {
  const _BalanceCard({required this.wallet});
  final WalletController wallet;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        gradient: AppColors.auroraGradient,
        borderRadius: BorderRadius.circular(28),
        boxShadow: [
          BoxShadow(
            color: AppColors.rose.withOpacity(0.3),
            blurRadius: 28,
            offset: const Offset(0, 14),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.account_balance_wallet_rounded,
                  color: Colors.white.withOpacity(0.9), size: 20),
              const SizedBox(width: 8),
              Text('Available balance',
                  style: TextStyle(
                      color: Colors.white.withOpacity(0.9),
                      fontWeight: FontWeight.w600,
                      fontSize: 14)),
            ],
          ),
          const SizedBox(height: 14),
          Obx(
            () => Row(
              crossAxisAlignment: CrossAxisAlignment.baseline,
              textBaseline: TextBaseline.alphabetic,
              children: [
                Text('${wallet.balance.value}',
                    style: AppTextStyles.wordmark.copyWith(fontSize: 44)),
                const SizedBox(width: 8),
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Text('coins',
                      style: TextStyle(
                          color: Colors.white.withOpacity(0.9),
                          fontWeight: FontWeight.w600,
                          fontSize: 15)),
                ),
              ],
            ),
          ),
          const SizedBox(height: 6),
          Text(
            'Calls and chat bill by the minute. Subscriptions and post '
            'unlocks are one-off.',
            style:
                TextStyle(color: Colors.white.withOpacity(0.85), fontSize: 13),
          ),
        ],
      ),
    );
  }
}

class _QuickAction extends StatelessWidget {
  const _QuickAction({
    required this.icon,
    required this.label,
    required this.onTap,
    this.primary = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool primary;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 16),
          decoration: BoxDecoration(
            gradient: primary ? AppColors.brandGradient : null,
            color: primary ? null : AppColors.surface,
            borderRadius: BorderRadius.circular(18),
          ),
          child: Column(
            children: [
              Icon(icon,
                  color: primary ? Colors.white : AppColors.rose, size: 22),
              const SizedBox(height: 6),
              Text(
                label,
                style: TextStyle(
                  color: primary ? Colors.white : AppColors.textPrimary,
                  fontWeight: FontWeight.w700,
                  fontSize: 13,
                ),
              ),
            ],
          ),
        ),
      );
}

class _Ledger extends StatelessWidget {
  const _Ledger({required this.wallet});
  final WalletController wallet;

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      if (wallet.error.value != null) {
        return ErrorStateView(
          title: 'Couldn\'t load wallet',
          message: wallet.error.value!,
          onRetry: wallet.load,
        );
      }
      if (wallet.transactions.isEmpty && !wallet.loading.value) {
        return const EmptyState(
          icon: Icons.receipt_long_rounded,
          title: 'No transactions yet',
          message: 'Top-ups and anything you spend will appear here.',
        );
      }
      return Column(
        children:
            wallet.transactions.map((t) => _LedgerRow(transaction: t)).toList(),
      );
    });
  }
}

class _LedgerRow extends StatelessWidget {
  const _LedgerRow({required this.transaction});
  final WalletTransaction transaction;

  static const Map<String, IconData> _icons = {
    'call': Icons.call_rounded,
    'chat': Icons.chat_bubble_rounded,
    'content': Icons.photo_library_rounded,
    'subscription': Icons.workspace_premium_rounded,
    'withdrawal': Icons.payments_rounded,
    'wallet': Icons.account_balance_wallet_rounded,
    'bonus': Icons.card_giftcard_rounded,
  };

  @override
  Widget build(BuildContext context) {
    final credit = transaction.isCredit;
    final color = credit ? AppColors.success : AppColors.error;
    final date = transaction.createdAt;
    final when = date != null ? DateFormat('d MMM, HH:mm').format(date.toLocal()) : '';
    // An admin's message (or the welcome text) says why coins arrived or left.
    final subtitle = transaction.note == null ? when : '${transaction.note} · $when';

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        children: [
          Container(
            height: 44,
            width: 44,
            decoration: BoxDecoration(
              color: color.withOpacity(0.12),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(
              _icons[transaction.stream] ?? Icons.swap_horiz_rounded,
              color: color,
              size: 20,
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(transaction.title,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text(subtitle,
                    style: AppTextStyles.subheading.copyWith(fontSize: 12)),
              ],
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${credit ? '+' : ''}${transaction.amount}',
                style: TextStyle(
                    color: color, fontWeight: FontWeight.w800, fontSize: 16),
              ),
              Text('${transaction.balanceAfter}', style: AppTextStyles.caption),
            ],
          ),
        ],
      ),
    );
  }
}
