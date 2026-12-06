import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/config/app_config.dart';
import '../../core/motion/blur_fade.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/earnings_model.dart';
import '../../data/models/wallet_model.dart';
import '../../core/widgets/coin.dart';
import 'withdraw_view.dart';

/// Earnings: what came in, from where, and what is left.
///
/// The two figures are deliberately shown apart because they answer different
/// questions and creators reasonably confuse them. **Totals** are gross credits
/// earned per stream, all time — the ring. **Balance** is the wallet right now,
/// on the vault card, and it is lower whenever the creator has spent anything:
/// the ledger includes debits, the totals count only the credit side.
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
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          color: AppColors.rose,
          onRefresh: () => _console.loadEarnings(),
          child: Obx(() {
            final earnings = _console.earnings.value;
            return ListView(
              controller: _scroll,
              // Clears the floating bottom bar.
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 120),
              physics: const AlwaysScrollableScrollPhysics(parent: BouncingScrollPhysics()),
              children: [
                BlurFade(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Earnings', style: AppTextStyles.heading.copyWith(fontSize: 30)),
                      const SizedBox(height: 2),
                      Text('Every coin you\'ve made, and where it came from', style: AppTextStyles.caption.copyWith(fontSize: 13)),
                    ],
                  ),
                ),
                const SizedBox(height: 20),
                BlurFade(
                  delay: const Duration(milliseconds: 70),
                  child: VaultCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Available balance',
                            style: AppTextStyles.caption.copyWith(color: Colors.white.withValues(alpha: 0.7), fontSize: 13)),
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            const Coin(size: 34),
                            const SizedBox(width: 10),
                            Flexible(
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                alignment: Alignment.centerLeft,
                                child: GoldFigure(earnings.balance, count: true, style: AppTextStyles.wordmark.copyWith(fontSize: 42, height: 1.1)),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 18),
                        if (AppConfig.withdrawalsEnabled)
                          GoldButton(
                            label: 'Withdraw',
                            icon: Icons.account_balance_rounded,
                            onTap: () => Get.to(() => const WithdrawView()),
                          )
                        else
                          const _PayoutsPending(),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                BlurFade(
                  delay: const Duration(milliseconds: 140),
                  child: _Breakdown(totals: earnings.totals),
                ),
                const SizedBox(height: 28),
                Text('Activity', style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w700, fontSize: 16)),
                const SizedBox(height: 12),
                if (earnings.transactions.isEmpty)
                  const EmptyState(
                    icon: Icons.receipt_long_rounded,
                    title: 'Nothing yet',
                    message: 'Calls, chat sessions, post sales and subscriptions '
                        'will appear here as they happen.',
                  )
                else
                  ..._byDay(earnings.transactions),
                PagingFooter(loading: _console.loadingEarnings.value),
              ],
            );
          }),
        ),
      ),
    );
  }

  /// The ledger in day groups — "Today", "Yesterday", "12 Oct" — each group
  /// one card. Grouped on every build, so paging in more rows just extends
  /// the last day or adds new ones.
  List<Widget> _byDay(List<WalletTransaction> rows) {
    final groups = <String, List<WalletTransaction>>{};
    for (final t in rows) {
      groups.putIfAbsent(_dayLabel(t.createdAt?.toLocal()), () => []).add(t);
    }
    return [
      for (final e in groups.entries) ...[
        Padding(
          padding: const EdgeInsets.only(left: 4, bottom: 8),
          child: Text(e.key.toUpperCase(),
              style: AppTextStyles.caption.copyWith(fontWeight: FontWeight.w700, letterSpacing: 0.8, fontSize: 11.5)),
        ),
        Container(
          margin: const EdgeInsets.only(bottom: 18),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: AppColors.fieldBorder),
          ),
          child: Column(
            children: [
              for (var i = 0; i < e.value.length; i++) ...[
                if (i > 0) Divider(height: 1, indent: 66, endIndent: 16, color: AppColors.divider),
                _Row(transaction: e.value[i]),
              ],
            ],
          ),
        ),
      ],
    ];
  }

  static String _dayLabel(DateTime? d) {
    if (d == null) return 'Earlier';
    final now = DateTime.now();
    final day = DateTime(d.year, d.month, d.day);
    final today = DateTime(now.year, now.month, now.day);
    final diff = today.difference(day).inDays;
    if (diff == 0) return 'Today';
    if (diff == 1) return 'Yesterday';
    return DateFormat(d.year == now.year ? 'd MMM' : 'd MMM y').format(d);
  }
}

/// Payouts do not exist server-side yet, and a "withdraw" button with nothing
/// behind it is worse than none. This says where the money is instead.
class _PayoutsPending extends StatelessWidget {
  const _PayoutsPending();

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: Colors.white.withValues(alpha: 0.12)),
        ),
        child: Row(
          children: [
            const Icon(Icons.schedule_rounded, size: 20, color: Colors.white),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Withdrawals are coming',
                      style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w700, color: Colors.white)),
                  const SizedBox(height: 3),
                  Text(
                    'Your coins are safe and keep accumulating. Cashing out '
                    'is not available yet.',
                    style: AppTextStyles.caption.copyWith(color: Colors.white.withValues(alpha: 0.7)),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
}

/// All-time earnings by stream: a ring split by share, with the total in its
/// middle, beside a legend carrying each stream's coins and percentage.
class _Breakdown extends StatelessWidget {
  const _Breakdown({required this.totals});
  final EarningsTotals totals;

  @override
  Widget build(BuildContext context) {
    final streams = [
      (Icons.call_rounded, 'Calls', totals.calls, AppColors.streamCalls),
      (Icons.chat_bubble_rounded, 'Chat', totals.chat, AppColors.streamChat),
      (Icons.photo_library_rounded, 'Post sales', totals.content, AppColors.streamPosts),
      (Icons.workspace_premium_rounded, 'Subscriptions', totals.subscriptions, AppColors.streamSubs),
    ];
    final sum = streams.fold<int>(0, (a, s) => a + s.$3);
    final still = MediaQuery.of(context).disableAnimations;
    // Plain-English compact ("22K"): en_IN abbreviates thousand as "T".
    final fmt = NumberFormat.compact(locale: 'en');

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: AppColors.fieldBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Where it came from', style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w700)),
          const SizedBox(height: 16),
          Row(
            children: [
              SizedBox(
                width: 116,
                height: 116,
                child: TweenAnimationBuilder<double>(
                  tween: Tween(begin: still ? 1 : 0, end: 1),
                  duration: const Duration(milliseconds: 900),
                  curve: const Cubic(0.16, 1, 0.3, 1),
                  builder: (_, t, child) => CustomPaint(
                    painter: _RingPainter(
                      parts: [for (final s in streams) (s.$3, s.$4)],
                      track: AppColors.field,
                      progress: t,
                    ),
                    child: child,
                  ),
                  child: Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(fmt.format(totals.total),
                            style: AppTextStyles.heading.copyWith(fontSize: 22, height: 1.1)),
                        Text('total', style: AppTextStyles.caption),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 18),
              Expanded(
                child: Column(
                  children: [
                    for (final s in streams)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Container(
                              margin: const EdgeInsets.only(top: 4),
                              width: 10,
                              height: 10,
                              decoration: BoxDecoration(color: s.$4, borderRadius: BorderRadius.circular(3)),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(s.$2, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTextStyles.caption),
                                  Text(NumberFormat.decimalPattern('en_IN').format(s.$3),
                                      style: AppTextStyles.figure.copyWith(fontSize: 13.5, fontWeight: FontWeight.w600)),
                                ],
                              ),
                            ),
                            Text(sum == 0 ? '—' : '${(s.$3 * 100 / sum).round()}%',
                                style: AppTextStyles.caption.copyWith(fontWeight: FontWeight.w600)),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter({required this.parts, required this.track, required this.progress});

  final List<(int, Color)> parts;
  final Color track;
  final double progress;

  static const _stroke = 14.0;
  static const _gap = 0.06; // radians between segments

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Rect.fromCircle(center: size.center(Offset.zero), radius: size.shortestSide / 2 - _stroke / 2);
    final base = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = _stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(rect, 0, math.pi * 2, false, base..color = track);

    final sum = parts.fold<int>(0, (a, p) => a + p.$1);
    if (sum == 0) return;
    final live = parts.where((p) => p.$1 > 0).toList();
    final gap = live.length > 1 ? _gap : 0.0;
    var start = -math.pi / 2;
    for (final p in live) {
      final sweep = (math.pi * 2 * p.$1 / sum) * progress;
      // Round caps reach past each end, so pull them in by the gap to keep
      // neighbouring segments apart.
      final drawn = math.max(0.001, sweep - gap - (live.length > 1 ? _stroke / rect.width : 0));
      canvas.drawArc(rect, start + gap / 2, drawn, false, base..color = p.$2);
      start += sweep;
    }
  }

  @override
  bool shouldRepaint(_RingPainter old) => old.progress != progress || old.parts != parts || old.track != track;
}

class _Row extends StatelessWidget {
  const _Row({required this.transaction});
  final WalletTransaction transaction;

  IconData get _icon => switch (transaction.type) {
        'call_credit' || 'call_debit' => Icons.call_rounded,
        'chat_credit' || 'chat_debit' => Icons.chat_bubble_rounded,
        'content_credit' || 'content_debit' => Icons.photo_library_rounded,
        'subscription_credit' || 'subscription_debit' => Icons.workspace_premium_rounded,
        'withdrawal_debit' || 'withdrawal_refund' => Icons.account_balance_rounded,
        _ => transaction.isCredit ? Icons.south_west_rounded : Icons.north_east_rounded,
      };

  @override
  Widget build(BuildContext context) {
    final credit = transaction.isCredit;
    final date = transaction.createdAt;

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 12, 16, 12),
      child: Row(
        children: [
          Container(
            height: 40,
            width: 40,
            decoration: BoxDecoration(
              color: credit ? AppColors.accent : AppColors.field,
              shape: BoxShape.circle,
            ),
            child: Icon(_icon, size: 18, color: credit ? AppColors.roseText : AppColors.textSecondary),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(transaction.title, style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w600)),
                if (transaction.note != null)
                  Text(transaction.note!, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTextStyles.caption),
                if (date != null) Text(DateFormat('HH:mm').format(date.toLocal()), style: AppTextStyles.caption),
              ],
            ),
          ),
          Text(
            '${credit ? '+' : '−'}${NumberFormat.decimalPattern('en_IN').format(transaction.amount.abs())}',
            style: AppTextStyles.figure.copyWith(
              fontWeight: FontWeight.w700,
              fontSize: 15,
              color: credit ? AppColors.success : AppColors.textPrimary,
            ),
          ),
          const SizedBox(width: 4),
          const Coin(size: 14),
        ],
      ),
    );
  }
}
