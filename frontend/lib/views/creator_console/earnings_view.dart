import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/config/app_config.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/wallet_model.dart';
import 'withdraw_view.dart';

/// Earnings: what came in, from where, and what is left.
///
/// The two figures are deliberately shown side by side because they answer
/// different questions and creators reasonably confuse them. **Totals** are
/// gross credits earned per stream, all time. **Balance** is the wallet right
/// now, and it is lower whenever the creator has spent anything — the ledger
/// includes debits, the totals count only the credit side.
class EarningsView extends StatefulWidget {
  const EarningsView({super.key});

  @override
  State<EarningsView> createState() => _EarningsViewState();
}

class _EarningsViewState extends State<EarningsView> {
  final ProviderConsoleController _console =
      Get.find<ProviderConsoleController>();
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    afterBuild(_console.loadEarnings);
    _scroll.addListener(() {
      if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 200) {
        _console.loadEarnings(more: true);
      }
    });
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Earnings',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: () => _console.loadEarnings(),
        child: Obx(() {
          final earnings = _console.earnings.value;
          return ListView(
            controller: _scroll,
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              Container(
                padding: const EdgeInsets.all(22),
                decoration: BoxDecoration(
                  gradient: AppColors.auroraGradient,
                  borderRadius: BorderRadius.circular(26),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Balance',
                        style: TextStyle(
                            color: Colors.white.withOpacity(0.9),
                            fontSize: 13)),
                    const SizedBox(height: 6),
                    Text('${earnings.balance} coins',
                        style: AppTextStyles.wordmark.copyWith(fontSize: 34)),
                    const SizedBox(height: 6),
                    Text(
                      'Earned ${earnings.totals.total} in total',
                      style: TextStyle(
                          color: Colors.white.withOpacity(0.85), fontSize: 13),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  _StreamCard(
                    icon: Icons.call_rounded,
                    label: 'Calls',
                    value: earnings.totals.calls,
                  ),
                  _StreamCard(
                    icon: Icons.chat_bubble_rounded,
                    label: 'Chat',
                    value: earnings.totals.chat,
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  _StreamCard(
                    icon: Icons.photo_library_rounded,
                    label: 'Post sales',
                    value: earnings.totals.content,
                  ),
                  _StreamCard(
                    icon: Icons.workspace_premium_rounded,
                    label: 'Subscriptions',
                    value: earnings.totals.subscriptions,
                  ),
                ],
              ),
              const SizedBox(height: 18),
              if (!AppConfig.withdrawalsEnabled)
                const _PayoutsPending()
              else
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton.icon(
                    onPressed: () => Get.to(() => const WithdrawView()),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.rose,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(18)),
                    ),
                    icon: const Icon(Icons.payments_rounded),
                    label: const Text('Withdraw',
                        style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                ),
              const SizedBox(height: 26),
              Text('Activity',
                  style: AppTextStyles.label.copyWith(fontSize: 15)),
              const SizedBox(height: 12),
              if (earnings.transactions.isEmpty)
                const EmptyState(
                  icon: Icons.receipt_long_rounded,
                  title: 'Nothing yet',
                  message: 'Calls, chat sessions, post sales and subscriptions '
                      'will appear here as they happen.',
                )
              else
                ...earnings.transactions.map((t) => _Row(transaction: t)),
              PagingFooter(loading: _console.loadingEarnings.value),
            ],
          );
        }),
      ),
    );
  }
}

/// Payouts do not exist server-side yet, and a "withdraw" button with nothing
/// behind it is worse than none. This says where the money is instead.
class _PayoutsPending extends StatelessWidget {
  const _PayoutsPending();

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppColors.field,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Row(
          children: [
            const Icon(Icons.schedule_rounded,
                size: 20, color: AppColors.textSecondary),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Withdrawals are coming',
                      style: AppTextStyles.body
                          .copyWith(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 3),
                  Text(
                    'Your coins are safe and keep accumulating. Cashing out '
                    'is not available yet.',
                    style: AppTextStyles.caption,
                  ),
                ],
              ),
            ),
          ],
        ),
      );
}

class _StreamCard extends StatelessWidget {
  const _StreamCard({
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final int value;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Container(
          margin: const EdgeInsets.only(right: 10),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(18),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: 18, color: AppColors.rose),
              const SizedBox(height: 10),
              Text('$value',
                  style: AppTextStyles.body
                      .copyWith(fontWeight: FontWeight.w800, fontSize: 18)),
              Text(label, style: AppTextStyles.caption),
            ],
          ),
        ),
      );
}

class _Row extends StatelessWidget {
  const _Row({required this.transaction});
  final WalletTransaction transaction;

  @override
  Widget build(BuildContext context) {
    final credit = transaction.isCredit;
    final color = credit ? AppColors.success : AppColors.error;
    final date = transaction.createdAt;

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          Container(
            height: 40,
            width: 40,
            decoration: BoxDecoration(
              color: color.withOpacity(0.12),
              borderRadius: BorderRadius.circular(13),
            ),
            child: Icon(
              credit ? Icons.south_west_rounded : Icons.north_east_rounded,
              size: 18,
              color: color,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(transaction.title,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                if (transaction.note != null)
                  Text(transaction.note!,
                      maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTextStyles.caption),
                if (date != null)
                  Text(DateFormat('d MMM, HH:mm').format(date.toLocal()),
                      style: AppTextStyles.caption),
              ],
            ),
          ),
          Text(
            '${credit ? '+' : ''}${transaction.amount}',
            style: TextStyle(
                color: color, fontWeight: FontWeight.w800, fontSize: 16),
          ),
        ],
      ),
    );
  }
}
