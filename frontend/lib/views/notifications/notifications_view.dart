import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/notifications_controller.dart';
import '../../core/notifications/push_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/notification_model.dart';

/// Profile → Notifications: everything the app has told this account —
/// payments, withdrawals, coins, subscribers, new posts, missed calls —
/// newest first. A tap marks it read and opens the place it is about, the
/// same place its push would have opened.
class NotificationsView extends StatefulWidget {
  const NotificationsView({super.key});

  @override
  State<NotificationsView> createState() => _NotificationsViewState();
}

class _NotificationsViewState extends State<NotificationsView> {
  final NotificationsController _list = Get.find<NotificationsController>();
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    afterBuild(_list.refreshList);
    _scroll.addListener(() {
      if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 200) {
        _list.loadMore();
      }
    });
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _open(AppNotification n) {
    _list.markRead(n);
    PushService.instance.openNotification(n.payload);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Notifications',
            style: TextStyle(fontWeight: FontWeight.w800)),
        actions: [
          Obx(() => _list.unread.value > 0
              ? TextButton(
                  onPressed: _list.markAllRead,
                  child: Text('Mark all read',
                      style: TextStyle(
                          color: AppColors.rose, fontWeight: FontWeight.w700)),
                )
              : const SizedBox.shrink()),
        ],
      ),
      body: SafeArea(
        top: false,
        child: RefreshIndicator(
          color: AppColors.rose,
          onRefresh: _list.refreshList,
          child: Obx(() {
            if (_list.loading.value && _list.items.isEmpty) {
              return const LoadingState(height: 400);
            }
            return ListView(
              controller: _scroll,
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                if (_list.error.value != null && _list.items.isEmpty)
                  ErrorStateView(
                    message: _list.error.value!,
                    onRetry: _list.refreshList,
                  )
                else if (_list.items.isEmpty)
                  const EmptyState(
                    icon: Icons.notifications_none_rounded,
                    title: 'No notifications yet',
                    message:
                        'Payments, coins, subscribers, new posts and missed '
                        'calls show up here.',
                  )
                else
                  ..._list.items.map(
                    (n) => _NotificationRow(notification: n, onTap: () => _open(n)),
                  ),
                PagingFooter(loading: _list.loadingMore.value),
              ],
            );
          }),
        ),
      ),
    );
  }
}

class _NotificationRow extends StatelessWidget {
  const _NotificationRow({required this.notification, required this.onTap});

  final AppNotification notification;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final n = notification;
    final (icon, tint) = _look(n);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: n.read ? AppColors.surface : AppColors.rose.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  height: 44,
                  width: 44,
                  decoration: BoxDecoration(
                    color: tint.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(icon, size: 22, color: tint),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              n.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: AppTextStyles.body.copyWith(
                                fontWeight:
                                    n.read ? FontWeight.w600 : FontWeight.w800,
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(_timeLabel(n.createdAt),
                              style: AppTextStyles.caption),
                        ],
                      ),
                      if (n.body.isNotEmpty) ...[
                        const SizedBox(height: 3),
                        Text(
                          n.body,
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.subheading.copyWith(fontSize: 13),
                        ),
                      ],
                    ],
                  ),
                ),
                if (!n.read) ...[
                  const SizedBox(width: 8),
                  Container(
                    margin: const EdgeInsets.only(top: 6),
                    height: 8,
                    width: 8,
                    decoration: BoxDecoration(
                      color: AppColors.rose,
                      shape: BoxShape.circle,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// Icon and colour per kind — money green, losses red, everything else rose.
  static (IconData, Color) _look(AppNotification n) {
    switch (n.type) {
      case 'payment_update':
        return n.data['status'] == 'refunded'
            ? (Icons.undo_rounded, AppColors.error)
            : (Icons.payments_rounded, AppColors.success);
      case 'coins_granted':
        return (Icons.card_giftcard_rounded, AppColors.success);
      case 'coins_deducted':
        return (Icons.remove_circle_outline_rounded, AppColors.error);
      case 'withdrawal_update':
        return n.data['status'] == 'paid'
            ? (Icons.account_balance_rounded, AppColors.success)
            : (Icons.account_balance_rounded, AppColors.error);
      case 'new_subscriber':
        return (Icons.person_add_alt_1_rounded, AppColors.rose);
      case 'subscription_expiring':
        return (Icons.workspace_premium_rounded, AppColors.rose);
      case 'new_content':
        return (Icons.photo_library_rounded, AppColors.rose);
      case 'call_ended':
        return (Icons.call_missed_rounded, AppColors.error);
      default:
        return (Icons.notifications_rounded, AppColors.rose);
    }
  }

  static String _timeLabel(DateTime at) {
    final local = at.toLocal();
    final diff = DateTime.now().difference(local);
    if (diff.inMinutes < 1) return 'now';
    if (diff.inHours < 1) return '${diff.inMinutes}m';
    if (diff.inDays < 1) return '${diff.inHours}h';
    if (diff.inDays < 7) return DateFormat('EEE').format(local);
    return DateFormat('d MMM').format(local);
  }
}
