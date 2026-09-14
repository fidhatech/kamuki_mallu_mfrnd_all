import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/remote_image.dart';
import '../../../data/models/chat_model.dart';
import '../../../data/models/content_model.dart';

/// One row in the transcript.
///
/// Three states are visible and all three matter: sending (grey), sent (a
/// tick) and failed (a retry affordance). A failed message is never silently
/// dropped, and the retry re-sends the **same** `clientMessageId` — generating
/// a new one is how you post the message twice.
class MessageBubble extends StatelessWidget {
  const MessageBubble({
    super.key,
    required this.message,
    required this.isMine,
    required this.onRetry,
    this.onOpenMedia,
  });

  final ChatMessage message;
  final bool isMine;
  final ValueChanged<String> onRetry;
  final ValueChanged<MediaRef>? onOpenMedia;

  @override
  Widget build(BuildContext context) {
    // System rows record what happened — "Session ended — 4 minute(s) billed".
    // They are how a user sees what a conversation cost without leaving it, so
    // they read as a note in the middle, not as a bubble from either party.
    if (message.isSystem) return _SystemNote(message: message);

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 3),
      child: Row(
        mainAxisAlignment:
            isMine ? MainAxisAlignment.end : MainAxisAlignment.start,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Flexible(
            child: Container(
              constraints: BoxConstraints(
                maxWidth: MediaQuery.of(context).size.width * 0.74,
              ),
              padding: message.isMedia
                  ? const EdgeInsets.all(4)
                  : const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(
                gradient: isMine ? AppColors.brandGradient : null,
                color: isMine ? null : AppColors.surface,
                borderRadius: BorderRadius.only(
                  topLeft: const Radius.circular(18),
                  topRight: const Radius.circular(18),
                  bottomLeft: Radius.circular(isMine ? 18 : 4),
                  bottomRight: Radius.circular(isMine ? 4 : 18),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (message.isMedia) _media(context),
                  if (message.body?.isNotEmpty ?? false)
                    Padding(
                      padding: message.isMedia
                          ? const EdgeInsets.fromLTRB(10, 8, 10, 2)
                          : EdgeInsets.zero,
                      child: Text(
                        message.body!,
                        style: TextStyle(
                          color:
                              isMine ? Colors.white : AppColors.textPrimary,
                          fontSize: 15,
                          height: 1.3,
                        ),
                      ),
                    ),
                  Padding(
                    padding: EdgeInsets.only(
                      top: 4,
                      right: message.isMedia ? 8 : 0,
                      bottom: message.isMedia ? 4 : 0,
                    ),
                    child: _Meta(message: message, isMine: isMine),
                  ),
                ],
              ),
            ),
          ),
          if (isMine && message.status == MessageStatus.stalled)
            IconButton(
              icon: const Icon(Icons.refresh_rounded,
                  size: 18, color: AppColors.error),
              tooltip: 'Retry',
              onPressed: () => onRetry(message.clientMessageId!),
            ),
        ],
      ),
    );
  }

  Widget _media(BuildContext context) {
    // An expired attachment is a normal render state, not an error: the
    // message stays in the transcript forever, only the bytes go after 24h.
    if (message.mediaExpired || (message.media == null && !message.isPending)) {
      return Container(
        height: 160,
        width: 220,
        decoration: BoxDecoration(
          color: AppColors.field,
          borderRadius: BorderRadius.circular(14),
        ),
        child: const Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.hourglass_disabled_rounded,
                color: AppColors.textSecondary),
            SizedBox(height: 8),
            Text('This photo has expired',
                style: TextStyle(
                    fontSize: 12, color: AppColors.textSecondary)),
          ],
        ),
      );
    }

    final media = message.media;
    return GestureDetector(
      onTap: media == null ? null : () => onOpenMedia?.call(media),
      child: Stack(
        alignment: Alignment.center,
        children: [
          RemoteImage(
            url: media?.url,
            cacheKey: media?.mediaId ?? message.mediaId,
            evictAt: media?.expiresAt,
            width: 220,
            height: 220 / (media?.aspectRatio ?? 1),
            borderRadius: BorderRadius.circular(14),
          ),
          if (message.type == 'video')
            Container(
              height: 44,
              width: 44,
              decoration: BoxDecoration(
                color: Colors.black.withOpacity(0.45),
                shape: BoxShape.circle,
              ),
              child: const Icon(Icons.play_arrow_rounded,
                  color: Colors.white, size: 26),
            ),
          if (message.isPending)
            Container(
              color: Colors.black.withOpacity(0.3),
              child: const Center(
                child: SizedBox(
                  height: 20,
                  width: 20,
                  child: CircularProgressIndicator(
                      strokeWidth: 2, color: Colors.white),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _Meta extends StatelessWidget {
  const _Meta({required this.message, required this.isMine});

  final ChatMessage message;
  final bool isMine;

  @override
  Widget build(BuildContext context) {
    final color = isMine ? Colors.white70 : AppColors.textSecondary;
    final time = message.createdAt == null
        ? ''
        : DateFormat('HH:mm').format(message.createdAt!.toLocal());

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(time, style: TextStyle(fontSize: 10.5, color: color)),
        if (isMine) ...[
          const SizedBox(width: 5),
          _statusIcon(color),
        ],
      ],
    );
  }

  Widget _statusIcon(Color color) {
    switch (message.status) {
      case MessageStatus.sending:
        return SizedBox(
          height: 10,
          width: 10,
          child: CircularProgressIndicator(strokeWidth: 1.4, color: color),
        );
      case MessageStatus.stalled:
        return Icon(Icons.error_outline_rounded, size: 12, color: color);
      case MessageStatus.failed:
        return const Icon(Icons.error_rounded,
            size: 12, color: AppColors.error);
      case MessageStatus.sent:
        return Icon(
          message.readAt != null ? Icons.done_all_rounded : Icons.done_rounded,
          size: 13,
          color: color,
        );
    }
  }
}

class _SystemNote extends StatelessWidget {
  const _SystemNote({required this.message});
  final ChatMessage message;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 40, vertical: 10),
        child: Center(
          child: Container(
            padding:
                const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
            decoration: BoxDecoration(
              color: AppColors.field,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
              message.body ?? '',
              textAlign: TextAlign.center,
              style: AppTextStyles.caption,
            ),
          ),
        ),
      );
}
