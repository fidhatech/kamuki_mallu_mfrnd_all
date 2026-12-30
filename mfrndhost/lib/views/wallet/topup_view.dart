import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/topup_controller.dart';
import '../../controllers/wallet_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/gradient_button.dart';
import '../../core/widgets/state_views.dart';
import '../../core/widgets/coin.dart';
import '../../data/models/topup_model.dart';

/// Buying credits.
///
/// The important behaviour is what happens *after* payment: nothing is
/// credited when the order is created, and the payment SDK's success callback
/// is not proof of anything. Credits land when the provider calls the
/// backend's webhook, which can arrive before or after that callback — so the
/// screen polls the wallet until the balance actually moves, and after about
/// ten seconds says "this is taking a while" rather than blocking forever or
/// claiming a failure that has not happened.
class TopupView extends StatefulWidget {
  const TopupView({super.key});

  @override
  State<TopupView> createState() => _TopupViewState();
}

class _TopupViewState extends State<TopupView> {
  final TopupController _topup = Get.find<TopupController>();
  final WalletController _wallet = Get.find<WalletController>();

  @override
  void initState() {
    super.initState();
    afterBuild(_topup.reset);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Add coins',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: Obx(() {
        switch (_topup.stage.value) {
          case TopupStage.settling:
            return const _Settling();
          case TopupStage.credited:
            return _Credited(
              balance: _wallet.balance.value,
              onDone: () => Navigator.of(context).pop(),
            );
          case TopupStage.slow:
            return _Slow(onRecheck: _topup.recheck);
          case TopupStage.failed:
            return Padding(
              padding: const EdgeInsets.all(20),
              child: ErrorStateView(
                title: 'Payment didn\'t go through',
                message: _topup.error.value ?? 'Please try again.',
                onRetry: _topup.reset,
              ),
            );
          case TopupStage.idle:
          case TopupStage.paying:
            return _Packages(topup: _topup, wallet: _wallet);
        }
      }),
    );
  }
}

class _Packages extends StatelessWidget {
  const _Packages({required this.topup, required this.wallet});

  final TopupController topup;
  final WalletController wallet;

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      if (topup.loading.value && topup.packages.isEmpty) {
        return const LoadingState();
      }
      if (topup.error.value != null && topup.packages.isEmpty) {
        return Padding(
          padding: const EdgeInsets.all(20),
          child: ErrorStateView(
            message: topup.error.value!,
            onRetry: topup.loadPackages,
          ),
        );
      }

      final best = topup.bestValue;
      return ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
        children: [
          VaultCard(
            padding: const EdgeInsets.all(20),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Current balance',
                          style: AppTextStyles.caption.copyWith(color: Colors.white.withValues(alpha: 0.7), fontSize: 13)),
                      const SizedBox(height: 6),
                      GoldFigure(wallet.balance.value, count: true, style: AppTextStyles.wordmark.copyWith(fontSize: 32, height: 1.1)),
                    ],
                  ),
                ),
                const Coin(size: 40),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Text(
            'Coins pay for calls by the minute, chat sessions, subscriptions '
            'and individual posts.',
            style: AppTextStyles.caption,
          ),
          const SizedBox(height: 20),
          if (topup.isDevProvider) const _DevProviderNotice(),
          ...topup.packages.map(
            (p) => _PackageTile(
              package: p,
              isBest: best?.id == p.id && topup.packages.length > 1,
              busy: topup.stage.value == TopupStage.paying &&
                  topup.selectedPackageId.value == p.id,
              onTap: () => topup.purchase(p),
            ),
          ),
          if (topup.packages.isEmpty)
            const EmptyState(
              icon: Icons.sell_outlined,
              title: 'No packages available',
              message: 'Coin bundles aren\'t configured on this server yet.',
            ),
        ],
      );
    });
  }
}

/// The dev provider moves no money and is disabled in production. Saying so is
/// better than a flow that looks like it worked.
class _DevProviderNotice extends StatelessWidget {
  const _DevProviderNotice();

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(bottom: 16),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.coral.withOpacity(0.1),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            const Icon(Icons.science_outlined,
                size: 18, color: AppColors.coral),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'Test mode — no real payment is taken. A live gateway has not '
                'been connected yet.',
                style: AppTextStyles.caption,
              ),
            ),
          ],
        ),
      );
}

class _PackageTile extends StatelessWidget {
  const _PackageTile({
    required this.package,
    required this.isBest,
    required this.busy,
    required this.onTap,
  });

  final TopupPackage package;
  final bool isBest;
  final bool busy;
  final VoidCallback onTap;

  static final _fmt = NumberFormat.decimalPattern('en_IN');

  /// Coins this pack gives beyond what its price buys at the base rate —
  /// 3,600 coins for ₹199 when ₹199 would normally buy 2,388 is +1,212.
  int get _bonusCoins =>
      package.credits - (package.credits * package.amountMinor / package.regularAmountMinor).round();

  @override
  Widget build(BuildContext context) {
    final deal = package.isDeal;
    final highlight = isBest || deal;
    return GestureDetector(
      onTap: busy ? null : onTap,
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.fromLTRB(16, 16, 20, 16),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(
            color: deal ? AppColors.gold : (isBest ? AppColors.rose : AppColors.fieldBorder),
            width: highlight ? 1.6 : 1,
          ),
          boxShadow: deal
              ? [BoxShadow(color: AppColors.gold.withValues(alpha: 0.22), blurRadius: 20, offset: const Offset(0, 8))]
              : null,
        ),
        child: Row(
          children: [
            Container(
              height: 48,
              width: 48,
              decoration: BoxDecoration(
                color: AppColors.goldWash,
                borderRadius: BorderRadius.circular(14),
              ),
              alignment: Alignment.center,
              // A bigger pack reads as a bigger stack.
              child: _CoinStack(count: package.credits >= 3000 ? 3 : (package.credits >= 1000 ? 2 : 1)),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${_fmt.format(package.credits)} coins',
                      style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w700)),
                  if (deal || isBest) ...[
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      children: [
                        if (deal && _bonusCoins > 0) _Badge('+${_fmt.format(_bonusCoins)} bonus coins', filled: true),
                        if (isBest) const _Badge('Best value'),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(width: 12),
            SizedBox(
              // Wide enough for "₹1,999" so prices line up down the list.
              width: 72,
              child: busy
                  ? const Align(
                      alignment: Alignment.centerRight,
                      child: SizedBox(
                        height: 20,
                        width: 20,
                        child: CircularProgressIndicator(strokeWidth: 2.2, color: AppColors.rose),
                      ),
                    )
                  : Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          package.priceLabel,
                          style: AppTextStyles.figure.copyWith(fontSize: 17, fontWeight: FontWeight.w600),
                        ),
                        if (deal) ...[
                          const SizedBox(height: 2),
                          Text(
                            package.regularPriceLabel,
                            style: AppTextStyles.figure.copyWith(
                              fontSize: 12.5,
                              color: AppColors.textSecondary,
                              decoration: TextDecoration.lineThrough,
                              decorationColor: AppColors.textSecondary,
                            ),
                          ),
                        ],
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

/// One to three coins, overlapped — a pack's size at a glance.
class _CoinStack extends StatelessWidget {
  const _CoinStack({required this.count});
  final int count;

  @override
  Widget build(BuildContext context) => SizedBox(
        width: 22.0 + 7 * (count - 1),
        height: 22.0 + 4 * (count - 1),
        child: Stack(
          children: [
            for (var i = 0; i < count; i++)
              Positioned(left: 7.0 * i, top: 4.0 * (count - 1 - i), child: const Coin(size: 22)),
          ],
        ),
      );
}

class _Badge extends StatelessWidget {
  const _Badge(this.label, {this.filled = false});

  final String label;

  /// Gold for the deal: bonus coins are coins, and the one thing on the list
  /// worth noticing first.
  final bool filled;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          gradient: filled ? AppColors.goldGradient : null,
          color: filled ? null : AppColors.accent,
          borderRadius: BorderRadius.circular(8),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 11,
            fontWeight: FontWeight.w600,
            color: filled ? const Color(0xFF4A2E00) : AppColors.roseText,
          ),
        ),
      );
}

class _Settling extends StatelessWidget {
  const _Settling();

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const CircularProgressIndicator(color: AppColors.rose),
              const SizedBox(height: 24),
              Text('Confirming your payment',
                  style: AppTextStyles.body
                      .copyWith(fontWeight: FontWeight.w700, fontSize: 17)),
              const SizedBox(height: 8),
              Text(
                'Coins are added by our payment provider, so this can take a '
                'few seconds.',
                textAlign: TextAlign.center,
                style: AppTextStyles.subheading,
              ),
            ],
          ),
        ),
      );
}

class _Credited extends StatelessWidget {
  const _Credited({required this.balance, required this.onDone});

  final int balance;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.check_circle_rounded,
                color: AppColors.success, size: 72),
            const SizedBox(height: 20),
            Text('Coins added', style: AppTextStyles.heading),
            const SizedBox(height: 8),
            Text('Your balance is now $balance coins.',
                style: AppTextStyles.subheading),
            const SizedBox(height: 28),
            GradientButton(label: 'Done', onPressed: onDone),
          ],
        ),
      );
}

class _Slow extends StatelessWidget {
  const _Slow({required this.onRecheck});
  final VoidCallback onRecheck;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.hourglass_bottom_rounded,
                color: AppColors.coral, size: 64),
            const SizedBox(height: 20),
            Text('This is taking a while', style: AppTextStyles.heading),
            const SizedBox(height: 8),
            Text(
              'Your payment may still be settling. Coins appear as soon as '
              'our provider confirms it — you don\'t need to pay again.',
              textAlign: TextAlign.center,
              style: AppTextStyles.subheading,
            ),
            const SizedBox(height: 28),
            GradientButton(label: 'Check again', onPressed: onRecheck),
          ],
        ),
      );
}
