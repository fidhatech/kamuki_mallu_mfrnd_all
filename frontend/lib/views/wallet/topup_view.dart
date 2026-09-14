import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/topup_controller.dart';
import '../../controllers/wallet_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/gradient_button.dart';
import '../../core/widgets/state_views.dart';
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
        title: const Text('Add credits',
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
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              gradient: AppColors.auroraGradient,
              borderRadius: BorderRadius.circular(24),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Current balance',
                          style: TextStyle(
                              color: Colors.white.withOpacity(0.9),
                              fontSize: 13)),
                      const SizedBox(height: 6),
                      Text('${wallet.balance.value} credits',
                          style: AppTextStyles.wordmark.copyWith(fontSize: 28)),
                    ],
                  ),
                ),
                const Icon(Icons.bolt_rounded, color: Colors.white, size: 34),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Text(
            'Credits pay for calls by the minute, chat sessions, subscriptions '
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
              message: 'Credit bundles aren\'t configured on this server yet.',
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

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: busy ? null : onTap,
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(
            color: isBest ? AppColors.rose : AppColors.fieldBorder,
            width: isBest ? 1.6 : 1,
          ),
        ),
        child: Row(
          children: [
            Container(
              height: 48,
              width: 48,
              decoration: BoxDecoration(
                gradient: AppColors.brandGradient,
                borderRadius: BorderRadius.circular(14),
              ),
              child: const Icon(Icons.bolt_rounded, color: Colors.white),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text('${package.credits} credits',
                          style: AppTextStyles.body
                              .copyWith(fontWeight: FontWeight.w800)),
                      if (isBest) ...[
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 8, vertical: 3),
                          decoration: BoxDecoration(
                            color: AppColors.rose.withOpacity(0.12),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: const Text('Best value',
                              style: TextStyle(
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.rose)),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 2),
                  Text(package.priceLabel, style: AppTextStyles.subheading),
                ],
              ),
            ),
            if (busy)
              const SizedBox(
                height: 20,
                width: 20,
                child: CircularProgressIndicator(
                    strokeWidth: 2.2, color: AppColors.rose),
              )
            else
              const Icon(Icons.arrow_forward_ios_rounded,
                  size: 16, color: AppColors.textSecondary),
          ],
        ),
      ),
    );
  }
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
                'Credits are added by our payment provider, so this can take a '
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
            Text('Credits added', style: AppTextStyles.heading),
            const SizedBox(height: 8),
            Text('Your balance is now $balance credits.',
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
              'Your payment may still be settling. Credits appear as soon as '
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
