import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/utils/billing_units.dart';
import '../../../core/widgets/coin.dart';
import '../../../core/widgets/remote_image.dart';
import '../../../data/models/creator_model.dart';

/// One creator on the home list: a wide row with the portrait on the left,
/// name, languages and bio beside it, and a button per call type they take
/// carrying that call's rate.
///
/// As with the grid card, the buttons decide nothing: the lock and the rate
/// come from the creator's access *rule* and rate card, and a tap reports the
/// call type so the caller can ask the server for a verdict.
class CreatorListTile extends StatefulWidget {
  const CreatorListTile({
    super.key,
    required this.creator,
    required this.onTap,
    required this.onCall,
    required this.preparing,
  });

  final CreatorSummary creator;
  final VoidCallback onTap;
  final void Function(String callType) onCall;

  /// The call type currently being checked with the server, if any.
  final String? preparing;

  @override
  State<CreatorListTile> createState() => _CreatorListTileState();
}

class _CreatorListTileState extends State<CreatorListTile> {
  bool _pressed = false;

  void _press(bool down) {
    if (_pressed != down) setState(() => _pressed = down);
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.creator;
    final still = MediaQuery.of(context).disableAnimations;
    final audio = c.availability.acceptingAudioCalls && c.pricing.audioPerMinute != null;
    final video = c.availability.acceptingVideoCalls && c.pricing.videoPerMinute != null;
    final langs = c.languages.map(_cap).take(2).join(' · ');
    final bio = c.bio?.trim() ?? '';

    return GestureDetector(
      onTapDown: (_) => _press(true),
      onTapUp: (_) => _press(false),
      onTapCancel: () => _press(false),
      onTap: widget.onTap,
      child: AnimatedScale(
        scale: _pressed ? 0.98 : 1,
        duration: still ? Duration.zero : const Duration(milliseconds: 200),
        curve: const Cubic(0.16, 1, 0.3, 1),
        child: Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: AppColors.fieldBorder.withValues(alpha: AppColors.dark ? 1 : 0.7)),
            boxShadow: [
              BoxShadow(
                color: (AppColors.dark ? Colors.black : AppColors.plum).withValues(alpha: AppColors.dark ? 0.3 : 0.07),
                blurRadius: 18,
                offset: const Offset(0, 8),
              ),
            ],
          ),
          child: IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _Portrait(creator: c),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text.rich(
                              TextSpan(children: [
                                TextSpan(text: c.label),
                                if (c.age != null)
                                  TextSpan(
                                    text: ', ${c.age}',
                                    style: TextStyle(fontWeight: FontWeight.w500, color: AppColors.textSecondary),
                                  ),
                              ]),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: AppTextStyles.subheading.copyWith(fontSize: 16.5, fontWeight: FontWeight.w800),
                            ),
                          ),
                          if (['audio', 'video', 'chat'].any(c.requiresSubscriptionFor)) ...[
                            const SizedBox(width: 6),
                            Icon(Icons.workspace_premium_rounded, size: 16, color: AppColors.goldText),
                          ],
                        ],
                      ),
                      const SizedBox(height: 3),
                      Text(
                        c.busy
                            ? (langs.isEmpty ? 'In another call' : 'In another call · $langs')
                            : c.online
                                ? (langs.isEmpty ? 'Online now' : 'Online now · $langs')
                                : (langs.isEmpty ? 'Offline' : langs),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTextStyles.caption.copyWith(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: c.busy
                              ? AppColors.busy
                              : c.online
                                  ? AppColors.success
                                  : AppColors.textSecondary,
                        ),
                      ),
                      if (bio.isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Text(
                          bio,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.caption.copyWith(fontSize: 12),
                        ),
                      ],
                      const SizedBox(height: 10),
                      _CallRow(
                        creator: c,
                        audio: audio,
                        video: video,
                        preparing: widget.preparing,
                        onCall: widget.onCall,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

String _cap(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);

class _Portrait extends StatelessWidget {
  const _Portrait({required this.creator});
  final CreatorSummary creator;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 92,
      child: Stack(
        fit: StackFit.expand,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(16),
            child: RemoteImage(
              url: creator.profilePhotoUrl,
              cacheKey: creator.id,
              fallbackInitials: creator.initials,
            ),
          ),
          if (creator.online || creator.busy)
            Positioned(
              left: 6,
              bottom: 6,
              child: Container(
                padding: const EdgeInsets.fromLTRB(6, 3, 8, 3),
                decoration: BoxDecoration(
                  color: AppColors.violet.withValues(alpha: 0.6),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      height: 6,
                      width: 6,
                      decoration: BoxDecoration(
                        color: creator.busy ? AppColors.busy : const Color(0xFF3DDC84),
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 4),
                    Text(
                      creator.busy ? 'In call' : 'Live',
                      style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w700),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// A button per offered call type, each showing its own rate.
class _CallRow extends StatelessWidget {
  const _CallRow({
    required this.creator,
    required this.audio,
    required this.video,
    required this.preparing,
    required this.onCall,
  });

  final CreatorSummary creator;
  final bool audio;
  final bool video;
  final String? preparing;
  final void Function(String callType) onCall;

  String _rate(String type) {
    final p = creator.pricing;
    final rate = p.rateFor(type) ?? 0;
    return rate <= 0 ? 'Free' : '$rate/${perBlock(p.blockFor(type))}';
  }

  @override
  Widget build(BuildContext context) {
    if (!audio && !video) {
      return Text(
        'Not taking calls',
        style: AppTextStyles.caption.copyWith(fontSize: 12, fontWeight: FontWeight.w600),
      );
    }
    if (creator.busy) return const _BusyPill(height: 34);
    return Row(
      children: [
        if (audio)
          Expanded(
            child: _CallButton(
              icon: creator.requiresSubscriptionFor('audio') ? Icons.lock_rounded : Icons.call_rounded,
              label: _rate('audio'),
              busy: preparing == 'audio',
              primary: false,
              onTap: () => onCall('audio'),
            ),
          ),
        if (audio && video) const SizedBox(width: 8),
        if (video)
          Expanded(
            child: _CallButton(
              icon: creator.requiresSubscriptionFor('video') ? Icons.lock_rounded : Icons.videocam_rounded,
              label: _rate('video'),
              busy: preparing == 'video',
              primary: true,
              onTap: () => onCall('video'),
            ),
          ),
      ],
    );
  }
}

class _CallButton extends StatefulWidget {
  const _CallButton({
    required this.icon,
    required this.label,
    required this.busy,
    required this.primary,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool busy;
  final bool primary;
  final VoidCallback onTap;

  @override
  State<_CallButton> createState() => _CallButtonState();
}

class _CallButtonState extends State<_CallButton> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    final fg = widget.primary ? Colors.white : AppColors.roseText;
    return GestureDetector(
      // Its own recognizer wins the arena, so a press never also opens the
      // profile.
      behavior: HitTestBehavior.opaque,
      onTapDown: (_) => setState(() => _down = true),
      onTapUp: (_) => setState(() => _down = false),
      onTapCancel: () => setState(() => _down = false),
      onTap: widget.busy
          ? null
          : () {
              HapticFeedback.lightImpact();
              widget.onTap();
            },
      child: AnimatedScale(
        scale: _down ? 0.9 : 1,
        duration: still ? Duration.zero : const Duration(milliseconds: 180),
        curve: Curves.easeOutBack,
        child: Container(
          height: 34,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            gradient: widget.primary ? AppColors.brandGradient : null,
            color: widget.primary ? null : AppColors.accent,
          ),
          alignment: Alignment.center,
          child: widget.busy
              ? SizedBox(height: 14, width: 14, child: CircularProgressIndicator(strokeWidth: 2, color: fg))
              : FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(widget.icon, size: 15, color: fg),
                      const SizedBox(width: 5),
                      if (widget.label != 'Free') ...[
                        const Coin(size: 12),
                        const SizedBox(width: 3),
                      ],
                      Text(
                        widget.label,
                        style: AppTextStyles.figure.copyWith(fontSize: 12, fontWeight: FontWeight.w700, color: fg),
                      ),
                    ],
                  ),
                ),
        ),
      ),
    );
  }
}

/// Stands in for the call buttons while the creator is on another call, so
/// the user sees it here instead of only after tapping call.
class _BusyPill extends StatelessWidget {
  const _BusyPill({required this.height});
  final double height;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: height,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        color: AppColors.busy.withValues(alpha: 0.12),
        border: Border.all(color: AppColors.busy.withValues(alpha: 0.4)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.phone_in_talk_rounded, size: 15, color: AppColors.busy),
          const SizedBox(width: 6),
          Text(
            'Busy on another call',
            style: AppTextStyles.caption.copyWith(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.busy),
          ),
        ],
      ),
    );
  }
}
