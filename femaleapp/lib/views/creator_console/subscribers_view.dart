import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/subscription_model.dart';

/// Who is subscribed.
///
/// The list deliberately includes people who have **cancelled but whose paid
/// period has not run out**. They still have access and they are still
/// subscribers until their expiry, so hiding them would misreport both the
/// count and the creator's reach — but they are labelled, because they are the
/// ones who will not be here next week.
class SubscribersView extends StatefulWidget {
  const SubscribersView({super.key});

  @override
  State<SubscribersView> createState() => _SubscribersViewState();
}

class _SubscribersViewState extends State<SubscribersView> {
  final ProviderConsoleController _console =
      Get.find<ProviderConsoleController>();
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    afterBuild(_console.loadSubscribers);
    _scroll.addListener(() {
      if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 200) {
        _console.loadSubscribers(more: true);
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
        title: const Text('Subscribers',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: () => _console.loadSubscribers(),
        child: Obx(() {
          if (_console.loadingSubscribers.value &&
              _console.subscribers.isEmpty) {
            return const LoadingState(height: 400);
          }
          if (_console.subscribers.isEmpty) {
            return ListView(
              padding: const EdgeInsets.all(20),
              physics: const AlwaysScrollableScrollPhysics(),
              children: const [
                EmptyState(
                  icon: Icons.workspace_premium_outlined,
                  title: 'No subscribers yet',
                  message:
                      'Publish subscriber-only posts to give people a reason '
                      'to subscribe.',
                ),
              ],
            );
          }
          return ListView(
            controller: _scroll,
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              ..._console.subscribers.map((s) => _Row(entry: s)),
              PagingFooter(loading: _console.loadingSubscribers.value),
            ],
          );
        }),
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.entry});
  final SubscriberEntry entry;

  @override
  Widget build(BuildContext context) {
    final expiry = entry.expiresAt;
    final expiryLabel =
        expiry == null ? '' : DateFormat('d MMM').format(expiry.toLocal());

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
            height: 44,
            width: 44,
            decoration: BoxDecoration(
              gradient: AppColors.brandGradient,
              borderRadius: BorderRadius.circular(14),
            ),
            alignment: Alignment.center,
            child: Text(
              entry.userName.characters.first.toUpperCase(),
              style: const TextStyle(
                  color: Colors.white, fontWeight: FontWeight.w800),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(entry.userName,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                Text(
                  entry.isCancelled
                      ? 'Cancelled · access until $expiryLabel'
                      : 'Until $expiryLabel',
                  style: AppTextStyles.caption.copyWith(
                    color: entry.isCancelled
                        ? AppColors.coral
                        : AppColors.textSecondary,
                  ),
                ),
              ],
            ),
          ),
          Text(
            entry.earnedCredits <= 0 ? 'Free' : '+${entry.earnedCredits}',
            style: AppTextStyles.label,
          ),
        ],
      ),
    );
  }
}
