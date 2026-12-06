import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/call_history_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/remote_image.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/call_history_model.dart';
import '../../core/utils/billing_units.dart';

/// The call log — everyone's own history, either side: a user sees calls
/// they placed, a creator sees calls they received. Reads like a native
/// phone dialer's recent-calls list on purpose: that vernacular (an arrow for
/// direction, red for anything that never connected) is already understood,
/// so nothing here needs a legend.
class CallHistoryView extends StatefulWidget {
  const CallHistoryView({super.key});

  @override
  State<CallHistoryView> createState() => _CallHistoryViewState();
}

class _CallHistoryViewState extends State<CallHistoryView> {
  final CallHistoryController _history = Get.find<CallHistoryController>();
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    afterBuild(_history.refreshHistory);
    _scroll.addListener(() {
      if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 200) {
        _history.loadMore();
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
        title: const Text('Call history',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: SafeArea(
        top: false,
        child: RefreshIndicator(
          color: AppColors.rose,
          onRefresh: _history.refreshHistory,
          child: Obx(() {
            if (_history.loading.value && _history.calls.isEmpty) {
              return const LoadingState(height: 400);
            }

            return ListView(
              controller: _scroll,
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                if (_history.error.value != null && _history.calls.isEmpty)
                  ErrorStateView(
                    message: _history.error.value!,
                    onRetry: _history.refreshHistory,
                  )
                else if (_history.calls.isEmpty)
                  const EmptyState(
                    icon: Icons.call_outlined,
                    title: 'No calls yet',
                    message:
                        'Calls you place or receive show up here, with what '
                        'they cost and how they ended.',
                  )
                else
                  ..._history.calls.map(
                    (entry) => _CallRow(
                      entry: entry,
                      avatarUrl: entry.peerPhotoId == null
                          ? null
                          : _history.avatarUrls[entry.peerPhotoId],
                    ),
                  ),
                PagingFooter(loading: _history.loadingMore.value),
              ],
            );
          }),
        ),
      ),
    );
  }
}

class _CallRow extends StatelessWidget {
  const _CallRow({required this.entry, this.avatarUrl});

  final CallHistoryEntry entry;
  final String? avatarUrl;

  @override
  Widget build(BuildContext context) {
    final flagged = entry.isMissedLike;
    final directionColor = flagged ? AppColors.error : AppColors.textSecondary;

    return Container(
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
            cacheKey: entry.peerPhotoId,
            width: 52,
            height: 52,
            borderRadius: BorderRadius.circular(18),
            fallbackInitials: entry.initials,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(_directionIcon(entry),
                        size: 16, color: directionColor),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        entry.peerName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTextStyles.body
                            .copyWith(fontWeight: FontWeight.w700),
                      ),
                    ),
                    Text(_timeLabel(entry.createdAt),
                        style: AppTextStyles.caption),
                  ],
                ),
                const SizedBox(height: 3),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        _outcomeLabel(entry),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTextStyles.subheading.copyWith(
                          fontSize: 13,
                          fontWeight:
                              flagged ? FontWeight.w700 : FontWeight.w400,
                          color: flagged
                              ? AppColors.error
                              : AppColors.textSecondary,
                        ),
                      ),
                    ),
                    if (entry.wasConnected && entry.creditsSpent > 0) ...[
                      const SizedBox(width: 8),
                      Text(
                        entry.direction == CallDirection.incoming
                            ? '+${entry.creditsSpent} coins'
                            : '${entry.creditsSpent} coins',
                        style: AppTextStyles.caption
                            .copyWith(fontWeight: FontWeight.w700),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  IconData _directionIcon(CallHistoryEntry entry) {
    if (entry.isMissedLike) {
      return entry.direction == CallDirection.incoming
          ? Icons.call_missed_rounded
          : Icons.call_missed_outgoing_rounded;
    }
    return entry.direction == CallDirection.incoming
        ? Icons.call_received_rounded
        : Icons.call_made_rounded;
  }

  String _outcomeLabel(CallHistoryEntry entry) {
    final kind = entry.isVideo ? 'video call' : 'call';
    switch (entry.outcome) {
      case CallOutcome.ended:
        final duration = entry.minutesBilled > 0
            ? billedTime(entry.minutesBilled * entry.blockSeconds)
            : 'Not billed';
        return '${entry.isVideo ? 'Video' : 'Audio'} · $duration';
      case CallOutcome.missed:
        return 'Missed $kind';
      case CallOutcome.rejected:
        return 'Declined $kind';
      case CallOutcome.cancelled:
        return 'Cancelled';
      case CallOutcome.ongoing:
      case CallOutcome.ringing:
        return 'In progress';
      case CallOutcome.unknown:
        return kind[0].toUpperCase() + kind.substring(1);
    }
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
