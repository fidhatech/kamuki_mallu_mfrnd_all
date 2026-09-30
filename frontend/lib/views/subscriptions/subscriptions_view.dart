import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/subscriptions_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/subscription_model.dart';
import '../creator/creator_profile_view.dart';
import '../../core/utils/billing_units.dart';

/// "My subscriptions".
///
/// Every row reads `active`, never `status`. The distinction is the whole
/// point of this screen: a cancelled subscription still grants access until
/// the paid week is up, and that grace period is exactly the state users think
/// they have already lost — so it gets its own label and a renew button rather
/// than being lumped in with "expired".
class SubscriptionsView extends StatefulWidget {
  const SubscriptionsView({super.key});

  @override
  State<SubscriptionsView> createState() => _SubscriptionsViewState();
}

class _SubscriptionsViewState extends State<SubscriptionsView> {
  final SubscriptionsController _controller =
      Get.find<SubscriptionsController>();

  @override
  void initState() {
    super.initState();
    afterBuild(_controller.load);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Subscriptions',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: _controller.load,
        child: Obx(() {
          if (_controller.loading.value && _controller.subscriptions.isEmpty) {
            return const LoadingState(height: 400);
          }
          return ListView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Nothing renews on its own — you choose when to pay again.',
                      style: AppTextStyles.caption,
                    ),
                  ),
                  Switch.adaptive(
                    value: _controller.activeOnly.value,
                    activeColor: AppColors.rose,
                    onChanged: _controller.toggleActiveOnly,
                  ),
                  Text('Active only', style: AppTextStyles.caption),
                ],
              ),
              const SizedBox(height: 12),
              if (_controller.error.value != null &&
                  _controller.subscriptions.isEmpty)
                ErrorStateView(
                  message: _controller.error.value!,
                  onRetry: _controller.load,
                )
              else if (_controller.subscriptions.isEmpty)
                const EmptyState(
                  icon: Icons.workspace_premium_outlined,
                  title: 'No subscriptions',
                  message:
                      'Subscribe to a creator to unlock their exclusive posts.',
                )
              else
                ..._controller.subscriptions.map(
                  (sub) => _SubscriptionRow(
                    subscription: sub,
                    onOpen: () => Get.to(
                      () => CreatorProfileView(creatorId: sub.creatorId),
                    )?.then((_) => _controller.load()),
                    onCancel: () => _cancel(sub),
                    onRenew: () => _renew(sub),
                  ),
                ),
            ],
          );
        }),
      ),
    );
  }

  Future<void> _cancel(SubscriptionModel sub) async {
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
            'is cut off before then.'),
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
    if (confirmed != true) return;
    final error = await _controller.cancel(sub);
    if (!mounted) return;
    if (error != null) AppSnackbar.error(context, error);
  }

  Future<void> _renew(SubscriptionModel sub) async {
    final error = await _controller.renew(sub);
    if (!mounted) return;
    if (error != null) {
      AppSnackbar.error(context, error);
    } else {
      AppSnackbar.success(context, 'Renewed for another ${periodName(sub.periodDays)}');
    }
  }
}

class _SubscriptionRow extends StatelessWidget {
  const _SubscriptionRow({
    required this.subscription,
    required this.onOpen,
    required this.onCancel,
    required this.onRenew,
  });

  final SubscriptionModel subscription;
  final VoidCallback onOpen;
  final VoidCallback onCancel;
  final VoidCallback onRenew;

  @override
  Widget build(BuildContext context) {
    final active = subscription.active;
    final expiry = subscription.expiresAt;
    final expiryLabel =
        expiry == null ? '' : DateFormat('d MMM').format(expiry.toLocal());

    final (statusLabel, statusColor) = active
        ? (
            subscription.inGracePeriod
                ? 'Ends $expiryLabel · cancelled'
                : 'Active until $expiryLabel',
            subscription.inGracePeriod ? AppColors.coral : AppColors.success,
          )
        : ('Expired $expiryLabel', AppColors.textSecondary);

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Column(
        children: [
          Row(
            children: [
              Container(
                height: 46,
                width: 46,
                decoration: BoxDecoration(
                  gradient: AppColors.brandGradient,
                  borderRadius: BorderRadius.circular(14),
                ),
                alignment: Alignment.center,
                child: Text(
                  (subscription.creatorName ?? '?')
                      .characters
                      .first
                      .toUpperCase(),
                  style: const TextStyle(
                      color: Colors.white, fontWeight: FontWeight.w800),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(subscription.creatorName ?? 'Creator',
                        style: AppTextStyles.body
                            .copyWith(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 3),
                    Text(statusLabel,
                        style: AppTextStyles.caption
                            .copyWith(color: statusColor)),
                  ],
                ),
              ),
              Text(
                subscription.priceCredits <= 0
                    ? 'Free'
                    : '${subscription.priceCredits}/wk',
                style: AppTextStyles.label,
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: onOpen,
                  style: OutlinedButton.styleFrom(
                    side: const BorderSide(color: AppColors.fieldBorder),
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14)),
                  ),
                  child: const Text('View',
                      style: TextStyle(
                          color: AppColors.textPrimary,
                          fontWeight: FontWeight.w700)),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: active && !subscription.inGracePeriod
                    ? TextButton(
                        onPressed: onCancel,
                        style: TextButton.styleFrom(
                          backgroundColor: AppColors.field,
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(14)),
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                        child: const Text('Cancel',
                            style: TextStyle(
                                color: AppColors.textSecondary,
                                fontWeight: FontWeight.w700)),
                      )
                    : TextButton(
                        onPressed: onRenew,
                        style: TextButton.styleFrom(
                          backgroundColor: AppColors.rose.withOpacity(0.1),
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(14)),
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                        child: const Text('Renew',
                            style: TextStyle(
                                color: AppColors.rose,
                                fontWeight: FontWeight.w700)),
                      ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
