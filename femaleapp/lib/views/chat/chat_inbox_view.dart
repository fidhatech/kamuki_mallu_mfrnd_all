import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/chat_inbox_controller.dart';
import '../../controllers/home_shell_controller.dart';
import '../../core/notifications/push_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/remote_image.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/chat_model.dart';
import '../home/home_tab.dart';
import 'chat_thread_view.dart';

/// The conversation list.
///
/// It is refreshed on open and on focus, and the socket keeps it live while it
/// is visible — a message for a thread that is not open bumps that row's
/// preview and unread count in place rather than waiting for a poll. (There is
/// no polling anywhere in chat; REST is only ever used to backfill.)
class ChatInboxView extends StatefulWidget {
  const ChatInboxView({super.key, this.chatRateResolver});

  /// Supplies the creator's chat rate when opening a thread. The inbox row
  /// does not carry pricing, and the thread screen needs it to label the
  /// session bar before any session exists.
  final int Function(String peerId)? chatRateResolver;

  @override
  State<ChatInboxView> createState() => _ChatInboxViewState();
}

class _ChatInboxViewState extends State<ChatInboxView>
    with WidgetsBindingObserver {
  final ChatInboxController _inbox = Get.find<ChatInboxController>();
  final ScrollController _scroll = ScrollController();
  final bool _isCreator = Get.isRegistered<AuthController>() &&
      (Get.find<AuthController>().user.value?.isServiceProvider ?? false);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    afterBuild(_inbox.refreshInbox);
    _scroll.addListener(() {
      if (_scroll.position.pixels >=
          _scroll.position.maxScrollExtent - 200) {
        _inbox.loadMore();
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _scroll.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // A backgrounded app has a dead socket, so anything that happened while
    // it was away arrived nowhere. REST is the catch-up.
    if (state == AppLifecycleState.resumed) _inbox.refreshInbox();
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: _inbox.refreshInbox,
        child: Obx(() {
          if (_inbox.loading.value && _inbox.threads.isEmpty) {
            return const LoadingState(height: 400);
          }

          return ListView(
            controller: _scroll,
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 120),
            // Always scrollable: with default physics a list shorter than the
            // viewport cannot overscroll on Android, so the pull never reaches
            // the refresh indicator — which is exactly the empty inbox people
            // retry on.
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              Row(
                children: [
                  Expanded(
                      child: Text('Messages', style: AppTextStyles.heading)),
                  if (_inbox.totalUnread > 0)
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 5),
                      decoration: BoxDecoration(
                        color: AppColors.rose,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Text(
                        '${_inbox.totalUnread} new',
                        style: const TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w800,
                          fontSize: 12,
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              Obx(() => PushService.instance.active.value
                  ? const SizedBox.shrink()
                  : _PushWarning()),
              const SizedBox(height: 12),
              if (_inbox.error.value != null && _inbox.threads.isEmpty)
                ErrorStateView(
                  message: _inbox.error.value!,
                  onRetry: _inbox.refreshInbox,
                )
              else if (_inbox.threads.isEmpty)
                EmptyState(
                  icon: Icons.chat_bubble_outline_rounded,
                  title: 'No conversations yet',
                  message:
                      'Find someone you\'d like to talk to and start a chat.',
                  // Creators wait to be messaged; there's no one for them
                  // to browse, so only users get the shortcut.
                  actionLabel: _isCreator ? null : 'Browse creators',
                  onAction: _isCreator
                      ? null
                      : () =>
                          Get.find<HomeShellController>().go(HomeTab.discover),
                )
              else
                ..._inbox.threads.map(
                  (thread) => _ThreadRow(
                    thread: thread,
                    avatarUrl: thread.peerPhotoId == null
                        ? null
                        : _inbox.avatarUrls[thread.peerPhotoId],
                    onTap: () => Get.to(
                      () => ChatThreadView(
                        threadId: thread.id,
                        peerId: thread.peerId,
                        peerName: thread.peerName,
                        chatRatePerMinute:
                            widget.chatRateResolver?.call(thread.peerId) ?? 0,
                      ),
                    )?.then((_) => _inbox.refreshInbox()),
                  ),
                ),
              PagingFooter(loading: _inbox.loadingMore.value),
            ],
          );
        }),
      ),
    );
  }
}

/// Shown while this phone is not registered for push. A socket dies when the
/// OS suspends the app. Saying so is better than a user concluding the product is broken
/// when a message they were sent never arrived.
class _PushWarning extends StatelessWidget {
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: AppColors.coral.withOpacity(0.09),
          borderRadius: BorderRadius.circular(14),
        ),
        child: Row(
          children: [
            const Icon(Icons.notifications_off_outlined,
                size: 18, color: AppColors.coral),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'Notifications are off, so messages only arrive while the '
                'app is open. Keep it in the foreground to stay reachable.',
                style: AppTextStyles.caption,
              ),
            ),
          ],
        ),
      );
}

class _ThreadRow extends StatelessWidget {
  const _ThreadRow({
    required this.thread,
    required this.onTap,
    this.avatarUrl,
  });

  final ChatThread thread;
  final String? avatarUrl;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final unread = thread.unreadCount > 0;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Row(
          children: [
            RemoteImage(
              url: avatarUrl,
              cacheKey: thread.peerPhotoId,
              width: 52,
              height: 52,
              borderRadius: BorderRadius.circular(18),
              fallbackInitials: thread.initials,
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
                          thread.peerName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.body.copyWith(
                            fontWeight:
                                unread ? FontWeight.w800 : FontWeight.w700,
                          ),
                        ),
                      ),
                      if (thread.lastMessageAt != null)
                        Text(
                          _timeLabel(thread.lastMessageAt!),
                          style: AppTextStyles.caption,
                        ),
                    ],
                  ),
                  const SizedBox(height: 3),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          thread.lastMessagePreview ?? 'No messages yet',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.subheading.copyWith(
                            fontSize: 13,
                            color: unread
                                ? AppColors.textPrimary
                                : AppColors.textSecondary,
                          ),
                        ),
                      ),
                      if (unread) ...[
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 7, vertical: 3),
                          decoration: const BoxDecoration(
                            color: AppColors.rose,
                            shape: BoxShape.circle,
                          ),
                          child: Text(
                            '${thread.unreadCount}',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 11,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  String _timeLabel(DateTime at) {
    final local = at.toLocal();
    final now = DateTime.now();
    final sameDay = local.year == now.year &&
        local.month == now.month &&
        local.day == now.day;
    return sameDay
        ? DateFormat('HH:mm').format(local)
        : DateFormat('d MMM').format(local);
  }
}
