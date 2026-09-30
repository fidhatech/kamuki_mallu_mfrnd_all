import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/remote_image.dart';
import '../../../data/models/creator_model.dart';
import '../../../core/utils/billing_units.dart';

/// One creator in the discovery grid, with the two call buttons on it.
///
/// The lock badges and the rates here come from the creator's `access`
/// **rule** and rate card, not from a verdict: `"video": "subscribers_only"`
/// means video needs a subscription, it does not say whether *this* viewer has
/// one. So the buttons do not decide anything — a tap asks the server
/// (`DiscoveryController.prepareCall`, which reads `GET /api/creators/{id}`)
/// and acts on the verdict that comes back. The pill is an entry point, never
/// a permission.
///
/// Which buttons appear is the creator's own choice: audio and video are
/// separate availability switches, and a creator who takes voice calls but not
/// video shows one pill, not two.
class CreatorCard extends StatelessWidget {
  const CreatorCard({
    super.key,
    required this.creator,
    required this.onTap,
    required this.onCall,
    required this.preparing,
  });

  final CreatorSummary creator;
  final VoidCallback onTap;

  /// `audio` or `video` — the card asks, the caller decides what happens.
  final void Function(String callType) onCall;

  /// The call type currently being checked with the server, if any.
  final String? preparing;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(22),
          boxShadow: [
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
            // The photo takes whatever is left after the name, languages and
            // call buttons have what they need — not a fixed square. A larger
            // system font then eats into the image instead of overflowing the
            // tile and clipping the buttons.
            Expanded(
              child: Stack(
                fit: StackFit.expand,
                children: [
                  RemoteImage(
                    url: creator.profilePhotoUrl,
                    cacheKey: creator.id,
                    fallbackInitials: creator.initials,
                  ),
                  if (creator.online)
                    const Positioned(top: 10, left: 10, child: _OnlinePill()),
                  Positioned(
                    top: 10,
                    right: 10,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        if (creator.requiresSubscriptionFor('video'))
                          const _LockBadge(
                              icon: Icons.videocam_rounded, label: 'Subs'),
                        if (creator.requiresSubscriptionFor('chat')) ...[
                          const SizedBox(height: 6),
                          const _LockBadge(
                              icon: Icons.chat_bubble_rounded, label: 'Subs'),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          creator.age == null
                              ? creator.label
                              : '${creator.label}, ${creator.age}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.body
                              .copyWith(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ],
                  ),
                  if (creator.languages.isNotEmpty) ...[
                    const SizedBox(height: 3),
                    Text(
                      creator.languages.take(2).join(' · '),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTextStyles.subheading.copyWith(fontSize: 11.5),
                    ),
                  ],
                  const SizedBox(height: 8),
                  _CallRow(
                    creator: creator,
                    onCall: onCall,
                    preparing: preparing,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _OnlinePill extends StatelessWidget {
  const _OnlinePill();

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: Colors.black.withOpacity(0.45),
          borderRadius: BorderRadius.circular(20),
        ),
        child: const Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              height: 7,
              width: 7,
              child: DecoratedBox(
                decoration: BoxDecoration(
                    color: AppColors.success, shape: BoxShape.circle),
              ),
            ),
            SizedBox(width: 5),
            Text('Online',
                style: TextStyle(
                    color: Colors.white,
                    fontSize: 10.5,
                    fontWeight: FontWeight.w700)),
          ],
        ),
      );
}

class _LockBadge extends StatelessWidget {
  const _LockBadge({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4),
        decoration: BoxDecoration(
          color: Colors.black.withOpacity(0.45),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 11, color: Colors.white),
            const SizedBox(width: 4),
            Text(label,
                style: const TextStyle(
                    color: Colors.white,
                    fontSize: 10,
                    fontWeight: FontWeight.w700)),
          ],
        ),
      );
}

/// The two call buttons. Only the types the creator is actually accepting are
/// drawn; with both off there is nothing to tap and the card says so rather
/// than offering a button that can only fail.
class _CallRow extends StatelessWidget {
  const _CallRow({
    required this.creator,
    required this.onCall,
    required this.preparing,
  });

  final CreatorSummary creator;
  final void Function(String callType) onCall;
  final String? preparing;

  @override
  Widget build(BuildContext context) {
    // An unpriced call type isn't offered at all — the platform hasn't set a
    // price for it — so it gets no button, same as one switched off.
    final audio = creator.availability.acceptingAudioCalls && creator.pricing.audioPerMinute != null;
    final video = creator.availability.acceptingVideoCalls && creator.pricing.videoPerMinute != null;

    if (!audio && !video) {
      return Row(
        children: [
          const Icon(Icons.phone_disabled_rounded,
              size: 13, color: AppColors.textSecondary),
          const SizedBox(width: 6),
          Expanded(
            child: Text('Not taking calls',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppTextStyles.caption),
          ),
        ],
      );
    }

    return Row(
      children: [
        if (audio)
          Expanded(
            child: _CallPill(
              icon: Icons.call_rounded,
              credits: creator.pricing.audioPerMinute!,
              block: creator.pricing.blockFor('audio'),
              locked: creator.requiresSubscriptionFor('audio'),
              busy: preparing == 'audio',
              primary: false,
              onTap: () => onCall('audio'),
            ),
          ),
        if (audio && video) const SizedBox(width: 6),
        if (video)
          Expanded(
            child: _CallPill(
              icon: Icons.videocam_rounded,
              credits: creator.pricing.videoPerMinute!,
              block: creator.pricing.blockFor('video'),
              locked: creator.requiresSubscriptionFor('video'),
              busy: preparing == 'video',
              primary: true,
              onTap: () => onCall('video'),
            ),
          ),
      ],
    );
  }
}

class _CallPill extends StatelessWidget {
  const _CallPill({
    required this.icon,
    required this.credits,
    this.block = 60,
    required this.locked,
    required this.busy,
    required this.primary,
    required this.onTap,
  });

  final IconData icon;
  final int credits;

  /// Seconds [credits] buys.
  final int block;
  final bool locked;
  final bool busy;
  final bool primary;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final foreground = primary ? Colors.white : AppColors.rose;

    return GestureDetector(
      onTap: busy ? null : onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 6),
        decoration: BoxDecoration(
          gradient: primary ? AppColors.brandGradient : null,
          color: primary ? null : AppColors.rose.withOpacity(0.1),
          borderRadius: BorderRadius.circular(13),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (busy)
              SizedBox(
                height: 13,
                width: 13,
                child: CircularProgressIndicator(
                    strokeWidth: 1.8, color: foreground),
              )
            else
              Icon(locked ? Icons.lock_rounded : icon,
                  size: 14, color: foreground),
            const SizedBox(width: 5),
            Flexible(
              child: Text(
                // `0` is a real price and means free, so it says so rather
                // than showing "0/min", which reads like a bug.
                credits <= 0 ? 'Free' : '$credits/${perBlock(block)}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: foreground,
                  fontWeight: FontWeight.w800,
                  fontSize: 11.5,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
