import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/utils/billing_units.dart';
import '../../../core/widgets/remote_image.dart';
import '../../../core/widgets/coin.dart';
import '../../../data/models/creator_model.dart';

/// One creator in discovery: a full-bleed portrait with the name set on it,
/// the price, and a round button per call type they take.
///
/// The lock and the rates come from the creator's `access` **rule** and rate
/// card, not from a verdict: `"video": "subscribers_only"` means video needs a
/// subscription, not whether *this* viewer has one. So the buttons decide
/// nothing — a tap asks the server (`DiscoveryController.prepareCall`) and
/// acts on the verdict. The button is an entry point, never a permission.
class CreatorCard extends StatefulWidget {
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

  /// Width : height of every card. Fixed, so the two offset columns stay
  /// level with each other however long the list gets.
  static const aspectRatio = 0.68;

  @override
  State<CreatorCard> createState() => _CreatorCardState();
}

class _CreatorCardState extends State<CreatorCard> {
  bool _pressed = false;

  void _press(bool down) {
    if (_pressed != down) setState(() => _pressed = down);
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.creator;
    final still = MediaQuery.of(context).disableAnimations;

    // An unpriced call type isn't offered — the platform hasn't set a price —
    // so it gets no button, same as one the creator switched off.
    final audio = c.availability.acceptingAudioCalls && c.pricing.audioPerMinute != null;
    final video = c.availability.acceptingVideoCalls && c.pricing.videoPerMinute != null;
    final lockedSomething = ['audio', 'video', 'chat'].any(c.requiresSubscriptionFor);

    return GestureDetector(
      onTapDown: (_) => _press(true),
      onTapUp: (_) => _press(false),
      onTapCancel: () => _press(false),
      onTap: widget.onTap,
      child: AnimatedScale(
        scale: _pressed ? 0.96 : 1,
        duration: still ? Duration.zero : const Duration(milliseconds: 220),
        curve: const Cubic(0.16, 1, 0.3, 1),
        child: AspectRatio(
          aspectRatio: CreatorCard.aspectRatio,
          child: DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(24),
              boxShadow: [
                BoxShadow(
                  color: AppColors.plum.withValues(alpha: 0.14),
                  blurRadius: 24,
                  offset: const Offset(0, 12),
                ),
              ],
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(24),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  RemoteImage(
                    url: c.profilePhotoUrl,
                    cacheKey: c.id,
                    fallbackInitials: c.initials,
                  ),
                  // Ink scrim, tinted toward the brand rather than flat black,
                  // so white type reads on any photo.
                  DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        stops: const [0, 0.34, 0.6, 1],
                        colors: [
                          AppColors.violet.withValues(alpha: 0.18),
                          Colors.transparent,
                          AppColors.violet.withValues(alpha: 0.6),
                          AppColors.violet.withValues(alpha: 0.94),
                        ],
                      ),
                    ),
                  ),
                  if (c.busy)
                    const Positioned(top: 12, left: 12, child: _BusyTag())
                  else if (c.online)
                    const Positioned(top: 12, left: 12, child: _LiveTag()),
                  if (lockedSomething)
                    const Positioned(top: 12, right: 12, child: _Glass(size: 28, child: Icon(Icons.lock_rounded, size: 14, color: Colors.white))),
                  Positioned(
                    left: 12,
                    right: 12,
                    bottom: 10,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text.rich(
                          TextSpan(children: [
                            TextSpan(text: c.label),
                            if (c.age != null)
                              TextSpan(
                                text: '  ${c.age}',
                                style: TextStyle(fontWeight: FontWeight.w400, color: Colors.white.withValues(alpha: 0.75)),
                              ),
                          ]),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontFamily: AppTextStyles.serif,
                            fontSize: 19,
                            fontWeight: FontWeight.w600,
                            letterSpacing: -0.2,
                            height: 1.1,
                            color: Colors.white,
                          ),
                        ),
                        const SizedBox(height: 4),
                        _Meta(creator: c, audio: audio, video: video),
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
      ),
    );
  }

}

String _cap(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);

/// The cheapest offered call rate, then their first language — the two
/// things someone scanning the grid compares.
class _Meta extends StatelessWidget {
  const _Meta({required this.creator, required this.audio, required this.video});

  final CreatorSummary creator;
  final bool audio;
  final bool video;

  @override
  Widget build(BuildContext context) {
    final soft = TextStyle(fontSize: 11.5, fontWeight: FontWeight.w500, color: Colors.white.withValues(alpha: 0.72));
    final lang = creator.languages.isEmpty ? null : _cap(creator.languages.first);

    String? price;
    if (audio || video) {
      final p = creator.pricing;
      final type = !video || (audio && p.audioPerMinute! <= p.videoPerMinute!) ? 'audio' : 'video';
      final rate = p.rateFor(type)!;
      price = rate <= 0 ? 'Free' : '$rate/${perBlock(p.blockFor(type))}';
    }

    return Row(
      children: [
        if (price != null) ...[
          const Coin(size: 13),
          const SizedBox(width: 4),
          Text(price, style: AppTextStyles.figure.copyWith(fontSize: 12, color: Colors.white)),
        ],
        if (lang != null)
          Flexible(
            child: Text(
              price == null ? lang : '   $lang',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: soft,
            ),
          ),
      ],
    );
  }
}

/// A pill per call type the creator takes, splitting the card's width.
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

  @override
  Widget build(BuildContext context) {
    if (!audio && !video) {
      return Text(
        'Not taking calls',
        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w500, color: Colors.white.withValues(alpha: 0.6)),
      );
    }
    if (creator.busy) {
      return Container(
        height: 38,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          color: Colors.white.withValues(alpha: 0.14),
          border: Border.all(color: Colors.white.withValues(alpha: 0.24)),
        ),
        child: const Text(
          'Busy on another call',
          style: TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700),
        ),
      );
    }
    return Row(
      children: [
        if (audio)
          Expanded(
            child: _CallButton(
              icon: creator.requiresSubscriptionFor('audio') ? Icons.lock_rounded : Icons.call_rounded,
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
  const _CallButton({required this.icon, required this.busy, required this.primary, required this.onTap});

  final IconData icon;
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
    return GestureDetector(
      // Its own recognizer wins the arena, so a button press never also opens
      // the profile or squeezes the card.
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
        scale: _down ? 0.86 : 1,
        duration: still ? Duration.zero : const Duration(milliseconds: 180),
        curve: Curves.easeOutBack,
        child: Container(
          height: 38,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            color: widget.primary ? AppColors.rose : Colors.white.withValues(alpha: 0.18),
            border: widget.primary ? null : Border.all(color: Colors.white.withValues(alpha: 0.28)),
            boxShadow: widget.primary
                ? [BoxShadow(color: AppColors.brand.withValues(alpha: 0.45), blurRadius: 14, offset: const Offset(0, 4))]
                : null,
          ),
          alignment: Alignment.center,
          child: AnimatedSwitcher(
            duration: const Duration(milliseconds: 180),
            child: widget.busy
                ? const SizedBox(
                    key: ValueKey('busy'),
                    height: 15,
                    width: 15,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : Icon(widget.icon, key: ValueKey(widget.icon), size: 18, color: Colors.white),
          ),
        ),
      ),
    );
  }
}

/// "Live" with a softly breathing green dot — the only moving thing on a
/// settled card, and only on the ones you can reach right now.
class _LiveTag extends StatefulWidget {
  const _LiveTag();

  @override
  State<_LiveTag> createState() => _LiveTagState();
}

class _LiveTagState extends State<_LiveTag> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.of(context).disableAnimations) {
      _c.stop();
      _c.value = 1;
    } else if (!_c.isAnimating) {
      _c.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return _Glass(
      padding: const EdgeInsets.fromLTRB(8, 5, 10, 5),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          AnimatedBuilder(
            animation: _c,
            builder: (_, __) => Container(
              height: 7,
              width: 7,
              decoration: BoxDecoration(
                color: const Color(0xFF3DDC84),
                shape: BoxShape.circle,
                boxShadow: [
                  BoxShadow(
                    color: const Color(0xFF3DDC84).withValues(alpha: 0.35 + 0.45 * _c.value),
                    blurRadius: 4 + 6 * _c.value,
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 6),
          const Text('Live', style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }
}

/// "In call" in place of "Live" while the creator is on another call.
class _BusyTag extends StatelessWidget {
  const _BusyTag();

  @override
  Widget build(BuildContext context) => _Glass(
        padding: const EdgeInsets.fromLTRB(8, 5, 10, 5),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              height: 7,
              width: 7,
              decoration: const BoxDecoration(color: AppColors.busy, shape: BoxShape.circle),
            ),
            const SizedBox(width: 6),
            const Text('In call', style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w600)),
          ],
        ),
      );
}

/// A translucent ink chip for anything laid over a photo. No backdrop blur:
/// a dozen blurs in a scrolling grid cost more than they read.
class _Glass extends StatelessWidget {
  const _Glass({required this.child, this.size, this.padding});

  final Widget child;
  final double? size;
  final EdgeInsets? padding;

  @override
  Widget build(BuildContext context) => Container(
        height: size,
        width: size,
        padding: padding,
        alignment: size == null ? null : Alignment.center,
        decoration: BoxDecoration(
          color: AppColors.violet.withValues(alpha: 0.42),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: Colors.white.withValues(alpha: 0.14)),
        ),
        child: child,
      );
}
