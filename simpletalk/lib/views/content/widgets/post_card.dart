import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/remote_image.dart';
import '../../../data/models/content_model.dart';

/// One post in a feed or grid.
///
/// The whole card branches on [ContentPost.entitled] and nothing else. It
/// never looks at `visibility` to decide whether to show media, because a
/// `subscribers` post is unlocked for a subscriber and locked for everyone
/// else — the same visibility, two different renders. The server has already
/// decided, and when it says no it sends no URL at all: only a teaser, a
/// count and a price.
class PostCard extends StatelessWidget {
  const PostCard({
    super.key,
    required this.post,
    required this.onTap,
    this.showCreator = false,
    this.compact = false,
    this.aspectRatio,
  });

  final ContentPost post;
  final VoidCallback onTap;
  final bool showCreator;
  final bool compact;

  /// Overrides the image's shape. The feed wants a tall 4:5 card — it is the
  /// only thing on screen — while a creator's profile carries the rate card,
  /// the buttons and the bio above it, and a square keeps more than one post
  /// in view from the moment the grid comes into reach.
  final double? aspectRatio;

  @override
  Widget build(BuildContext context) {
    final cover = post.entitled
        ? (post.media.isNotEmpty ? post.media.first : post.preview)
        : post.preview;

    return GestureDetector(
      onTap: onTap,
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(compact ? 16 : 22),
          boxShadow: compact
              ? null
              : [
                  BoxShadow(
                    color: Colors.black.withOpacity(0.05),
                    blurRadius: 16,
                    offset: const Offset(0, 8),
                  ),
                ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            AspectRatio(
              aspectRatio: aspectRatio ?? (compact ? 1 : 4 / 5),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  RemoteImage(
                    url: cover?.url,
                    cacheKey: cover?.mediaId,
                    blurred: !post.entitled,
                    fallbackInitials: post.creatorName?.characters.first
                        .toUpperCase(),
                  ),
                  if (!post.entitled) _LockOverlay(post: post, compact: compact),
                  if (post.entitled && post.mediaCount > 1)
                    Positioned(
                      top: 10,
                      right: 10,
                      child: _Pill(
                        icon: Icons.collections_rounded,
                        label: '${post.mediaCount}',
                      ),
                    ),
                  if (post.entitled && (cover?.isVideo ?? false))
                    const Positioned(
                      top: 10,
                      left: 10,
                      child: _Pill(
                          icon: Icons.play_arrow_rounded, label: 'Video'),
                    ),
                  if (post.isTakenDown)
                    const Positioned(
                      bottom: 10,
                      left: 10,
                      child: _Pill(
                        icon: Icons.visibility_off_rounded,
                        label: 'Taken down',
                      ),
                    ),
                ],
              ),
            ),
            if (!compact && (post.caption?.isNotEmpty ?? false))
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 12, 14, 0),
                child: Text(
                  post.caption!,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: AppTextStyles.body,
                ),
              ),
            if (!compact)
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 14),
                child: Row(
                  children: [
                    if (showCreator && post.creatorName != null) ...[
                      Text(
                        post.creatorName!,
                        style: AppTextStyles.label,
                      ),
                      const SizedBox(width: 10),
                    ],
                    const Spacer(),
                    Icon(Icons.remove_red_eye_outlined,
                        size: 15, color: AppColors.textSecondary),
                    const SizedBox(width: 4),
                    Text('${post.viewCount}',
                        style: AppTextStyles.caption),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// What a viewer sees instead of the media. It has to carry enough to make the
/// decision — how many items, what it costs, and which of the two CTAs applies
/// — without leaking anything behind the lock.
class _LockOverlay extends StatelessWidget {
  const _LockOverlay({required this.post, this.compact = false});

  final ContentPost post;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final subscription = post.lockReason == LockReason.subscriptionRequired;
    return Container(
      color: Colors.black.withOpacity(0.28),
      padding: EdgeInsets.all(compact ? 8 : 16),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Container(
            height: compact ? 34 : 48,
            width: compact ? 34 : 48,
            decoration: BoxDecoration(
              color: Colors.white.withOpacity(0.22),
              shape: BoxShape.circle,
            ),
            child: Icon(
              subscription ? Icons.workspace_premium_rounded : Icons.lock_rounded,
              color: Colors.white,
              size: compact ? 18 : 24,
            ),
          ),
          if (!compact) ...[
            const SizedBox(height: 12),
            Text(
              subscription ? 'Subscribers only' : post.priceLabel,
              textAlign: TextAlign.center,
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w800,
                fontSize: 15,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              post.mediaCount == 1 ? '1 item' : '${post.mediaCount} items',
              style: TextStyle(
                color: Colors.white.withOpacity(0.85),
                fontSize: 12,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.icon, required this.label});
  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: Colors.black.withOpacity(0.45),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 12, color: Colors.white),
            const SizedBox(width: 4),
            Text(label,
                style: const TextStyle(
                    color: Colors.white,
                    fontSize: 10.5,
                    fontWeight: FontWeight.w700)),
          ],
        ),
      );
}
