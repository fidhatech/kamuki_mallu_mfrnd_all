import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';

import '../../controllers/home_shell_controller.dart';
import '../../controllers/provider_console_controller.dart';
import '../../core/motion/blur_fade.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/brand_logo.dart';
import '../../core/widgets/coin.dart';
import '../../core/widgets/signal_waves.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/provider_profile_model.dart';
import '../home/home_tab.dart';
import 'edit_profile_view.dart';
import 'subscribers_view.dart';
import 'verification_view.dart';
import 'withdraw_view.dart';
import '../../core/utils/billing_units.dart';

/// The creator's home screen.
///
/// It is a working console from the first launch, not a waiting room: a
/// creator is live from the moment they sign up, appears in discovery
/// immediately, and can take calls and chat straight away. The one state that
/// changes that is an **admin suspension**, and when it happens the banner
/// says plainly that only an admin can lift it — re-uploading a voice sample
/// or a photo will not, and letting a creator believe otherwise wastes their
/// time.
class ConsoleView extends StatefulWidget {
  const ConsoleView({super.key});

  @override
  State<ConsoleView> createState() => _ConsoleViewState();
}

class _ConsoleViewState extends State<ConsoleView> {
  final ProviderConsoleController _console =
      Get.find<ProviderConsoleController>();

  @override
  void initState() {
    super.initState();
    afterBuild(_console.load);
  }

  /// What the creator has filled in so far. A profile with no photo is the
  /// single biggest reason a creator gets no calls, so the tile says which
  /// piece is missing rather than just "Edit".
  String _profileSubtitle(ProviderProfile profile) {
    final missing = <String>[
      if (profile.profilePhotoId == null || profile.profilePhotoId!.isEmpty)
        'photo',
      if (profile.bio == null || profile.bio!.trim().isEmpty) 'bio',
      if (profile.languages.isEmpty) 'languages',
    ];
    if (missing.isEmpty) {
      return 'Photos, bio, languages — all set';
    }
    return 'Add your ${missing.join(', ')}';
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: _console.load,
        child: Obx(() {
          final profile = _console.profile.value;
          if (profile == null) {
            if (_console.loading.value) return const LoadingState(height: 400);
            return ListView(
              padding: const EdgeInsets.all(20),
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                ErrorStateView(
                  title: 'Couldn\'t load your studio',
                  message: _console.error.value ?? 'Please try again.',
                  onRetry: _console.load,
                ),
              ],
            );
          }

          final availability = profile.availability;
          final live = !profile.verification.isSuspended &&
              (availability.acceptingAudioCalls || availability.acceptingVideoCalls || availability.acceptingChats);
          final profileTodo = _profileSubtitle(profile);

          return ListView(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 120),
            physics: const AlwaysScrollableScrollPhysics(parent: BouncingScrollPhysics()),
            children: [
              BlurFade(
                child: Row(
                  children: [
                    const BrandLogo(size: 44),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(_greeting(), style: AppTextStyles.caption.copyWith(fontSize: 13)),
                          Text(
                            profile.displayName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: AppTextStyles.heading.copyWith(fontSize: 24),
                          ),
                        ],
                      ),
                    ),
                    _LivePill(live: live),
                  ],
                ),
              ),
              const SizedBox(height: 20),
              if (profile.verification.isSuspended) _SuspendedBanner(verification: profile.verification),
              BlurFade(delay: const Duration(milliseconds: 70), child: _EarningsCard(console: _console)),
              const SizedBox(height: 28),
              BlurFade(
                delay: const Duration(milliseconds: 140),
                child: _AvailabilityCard(console: _console, profile: profile),
              ),
              Obx(() => _console.mustStayInForeground
                  ? const _Note(icon: Icons.notifications_off_outlined, text: 'Notifications are off, so calls only ring with the app open.')
                  : const SizedBox.shrink()),
              const SizedBox(height: 28),
              BlurFade(
                delay: const Duration(milliseconds: 210),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const _SectionTitle('Your studio'),
                    Container(
                      decoration: BoxDecoration(
                        color: AppColors.surface,
                        borderRadius: BorderRadius.circular(24),
                        border: Border.all(color: AppColors.fieldBorder),
                      ),
                      child: Column(
                        children: [
                          _Action(
                            icon: Icons.person_rounded,
                            title: 'Profile',
                            value: profileTodo.startsWith('Add') ? profileTodo : 'All set',
                            attention: profileTodo.startsWith('Add'),
                            onTap: () => Get.to(() => const EditProfileView()),
                          ),
                          const _RowDivider(),
                          _Action(
                            icon: Icons.photo_library_rounded,
                            title: 'Posts',
                            value: '${profile.stats.contentCount} published',
                            // Switches tabs rather than pushing a copy: posting has its
                            // own destination, and a pushed copy would render without
                            // the bottom bar while the bar still highlighted Studio.
                            onTap: () => Get.find<HomeShellController>().go(HomeTab.social),
                          ),
                          const _RowDivider(),
                          _Action(
                            icon: Icons.workspace_premium_rounded,
                            title: 'Subscribers',
                            value: '${profile.stats.subscriberCount} active',
                            onTap: () => Get.to(() => const SubscribersView()),
                          ),
                          const _RowDivider(),
                          _Action(
                            icon: Icons.mic_rounded,
                            title: 'Voice',
                            value: profile.verification.hasVoiceSample ? 'On file' : 'Record a sample',
                            attention: !profile.verification.hasVoiceSample,
                            onTap: () => Get.to(() => const VerificationView()),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          );
        }),
      ),
    );
  }

  static String _greeting() {
    final h = DateTime.now().hour;
    if (h < 5) return 'Up late';
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }
}

class _SuspendedBanner extends StatelessWidget {
  const _SuspendedBanner({required this.verification});
  final VerificationInfo verification;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(bottom: 16),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppColors.error.withOpacity(0.08),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: AppColors.error.withOpacity(0.3)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.pause_circle_filled_rounded,
                    color: AppColors.error),
                const SizedBox(width: 10),
                Text('Your account is suspended',
                    style: AppTextStyles.body.copyWith(
                        fontWeight: FontWeight.w800, color: AppColors.error)),
              ],
            ),
            const SizedBox(height: 10),
            if (verification.rejectionReason?.isNotEmpty ?? false)
              Text(verification.rejectionReason!, style: AppTextStyles.body),
            const SizedBox(height: 8),
            Text(
              'You are hidden from discovery, and calls and chat are closed. '
              'Only an admin can lift this — uploading a new photo or voice '
              'sample will not change it.',
              style: AppTextStyles.caption,
            ),
          ],
        ),
      );
}

/// The balance in gold on the vault card; a bar splitting what's been earned
/// by where it came from (labels only — exact coins per source are on the
/// Earnings tab); the subscriber count, as people; and Withdraw, so every
/// money action lives on the money card. Tapping the card opens Earnings.
class _EarningsCard extends StatelessWidget {
  const _EarningsCard({required this.console});
  final ProviderConsoleController console;

  static const _streams = [
    ('Calls', AppColors.streamCalls),
    ('Chat', AppColors.streamChat),
    ('Posts', AppColors.streamPosts),
    ('Subscriptions', AppColors.streamSubs),
  ];

  @override
  Widget build(BuildContext context) {
    return VaultCard(
      // Earnings is a tab, not a sub-page: switch to it so the bottom bar
      // follows, rather than stacking a second copy over the Studio tab.
      onTap: () => Get.find<HomeShellController>().go(HomeTab.earnings),
      padding: const EdgeInsets.fromLTRB(20, 18, 20, 18),
      child: Obx(() {
        final earnings = console.earnings.value;
        final t = earnings.totals;
        final parts = [t.calls, t.chat, t.content, t.subscriptions];
        final total = parts.fold<int>(0, (a, b) => a + b);
        final subs = console.profile.value?.stats.subscriberCount ?? 0;
        final soft = Colors.white.withValues(alpha: 0.62);
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Text('Balance', style: AppTextStyles.caption.copyWith(color: soft, fontSize: 13)),
                const Spacer(),
                // People, not coins: how many subscribe right now.
                Container(
                  padding: const EdgeInsets.fromLTRB(8, 4, 10, 4),
                  decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(999)),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.workspace_premium_rounded, size: 14, color: Colors.white),
                      const SizedBox(width: 5),
                      Text('$subs ${subs == 1 ? 'subscriber' : 'subscribers'}',
                          style: AppTextStyles.caption.copyWith(color: Colors.white, fontWeight: FontWeight.w600)),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                const Coin(size: 34),
                const SizedBox(width: 10),
                Flexible(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: GoldFigure(earnings.balance, count: true, style: AppTextStyles.wordmark.copyWith(fontSize: 42, height: 1.1)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 18),
            // Where the money came from. An empty track until the first coin.
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              // Full width and a stretched row: bare ColoredBoxes have no size
              // of their own, so without both the bar collapsed to nothing.
              child: SizedBox(
                height: 6,
                width: double.infinity,
                child: total == 0
                    ? ColoredBox(color: Colors.white.withValues(alpha: 0.1))
                    : Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (var i = 0; i < parts.length; i++)
                            if (parts[i] > 0)
                              Expanded(
                                flex: parts[i],
                                child: TweenAnimationBuilder<double>(
                                  tween: Tween(begin: 0, end: 1),
                                  duration: Duration(milliseconds: 700 + i * 120),
                                  curve: const Cubic(0.16, 1, 0.3, 1),
                                  builder: (context, v, _) => FractionallySizedBox(
                                    alignment: Alignment.centerLeft,
                                    widthFactor: v,
                                    child: ColoredBox(color: _streams[i].$2),
                                  ),
                                ),
                              ),
                        ],
                      ),
              ),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 14,
              runSpacing: 6,
              children: [
                for (var i = 0; i < parts.length; i++)
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(width: 7, height: 7, decoration: BoxDecoration(color: _streams[i].$2, shape: BoxShape.circle)),
                      const SizedBox(width: 6),
                      Text(_streams[i].$1, style: AppTextStyles.caption.copyWith(color: soft)),
                    ],
                  ),
              ],
            ),
            const SizedBox(height: 18),
            Row(
              children: [
                Expanded(
                  child: GoldButton(
                    label: 'Withdraw',
                    icon: Icons.account_balance_rounded,
                    onTap: () => Get.to(() => const WithdrawView()),
                  ),
                ),
                const SizedBox(width: 10),
                // The whole card opens Earnings too; this says so.
                Container(
                  height: 52,
                  width: 52,
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: Colors.white.withValues(alpha: 0.14)),
                  ),
                  child: const Icon(Icons.north_east_rounded, color: Colors.white, size: 22),
                ),
              ],
            ),
          ],
        );
      }),
    );
  }
}

/// "Live" with a breathing green dot while the creator is taking anything;
/// "Offline" otherwise — their state at a glance, before any detail.
class _LivePill extends StatefulWidget {
  const _LivePill({required this.live});
  final bool live;

  @override
  State<_LivePill> createState() => _LivePillState();
}

class _LivePillState extends State<_LivePill> with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _sync();
  }

  @override
  void didUpdateWidget(covariant _LivePill oldWidget) {
    super.didUpdateWidget(oldWidget);
    _sync();
  }

  void _sync() {
    if (widget.live && !MediaQuery.of(context).disableAnimations) {
      if (!_pulse.isAnimating) _pulse.repeat();
    } else {
      _pulse.stop();
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final color = widget.live ? AppColors.success : AppColors.textSecondary;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 250),
      padding: const EdgeInsets.fromLTRB(10, 7, 12, 7),
      decoration: BoxDecoration(
        color: widget.live ? AppColors.success.withValues(alpha: 0.1) : AppColors.field,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: 14,
            height: 14,
            child: AnimatedBuilder(
              animation: _pulse,
              builder: (context, _) => Stack(
                alignment: Alignment.center,
                children: [
                  if (widget.live)
                    Container(
                      width: 8 + 6 * _pulse.value,
                      height: 8 + 6 * _pulse.value,
                      decoration: BoxDecoration(color: color.withValues(alpha: 0.35 * (1 - _pulse.value)), shape: BoxShape.circle),
                    ),
                  Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
                ],
              ),
            ),
          ),
          const SizedBox(width: 6),
          Text(widget.live ? 'Live' : 'Offline', style: AppTextStyles.label.copyWith(color: color)),
        ],
      ),
    );
  }
}

/// Availability is the creator's own switch, not something derived from the
/// socket. Being connected and being open for calls are different things, and
/// the difference is what the user app sees as `creator_unavailable` rather
/// than "offline".
///
/// Audio and video are **separate** switches. A creator happy to talk but not
/// to be seen turns video off and keeps audio on, and the user app then offers
/// only the audio button — on the profile and on the discovery card. Turning
/// both off is the same thing as not accepting calls at all, and the card says
/// so rather than leaving the creator to work it out.
class _AvailabilityCard extends StatelessWidget {
  const _AvailabilityCard({required this.console, required this.profile});

  final ProviderConsoleController console;
  final ProviderProfile profile;

  @override
  Widget build(BuildContext context) {
    final availability = profile.availability;
    final suspended = profile.verification.isSuspended;
    final noCalls = !availability.acceptingAudioCalls && !availability.acceptingVideoCalls;
    Widget tile(IconData icon, String label, String feature, bool on, ValueChanged<bool> set) {
      final earn = profile.earnings.forFeature(feature);
      return Expanded(
        child: _ChannelTile(
          icon: icon,
          label: label,
          earn: earn,
          per: perBlock(profile.earnings.blockFor(feature)),
          // An unpriced stream can't be taken, whatever the stored switch says.
          on: on && earn != null,
          // Unpriced is unavailable, never free: nothing to switch on.
          onChanged: suspended || earn == null ? null : set,
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _SectionTitle('Taking right now', trailing: 'Tap to switch'),
        Row(
          children: [
            tile(Icons.call_rounded, 'Audio', 'audio', availability.acceptingAudioCalls, (v) => _set(context, audio: v)),
            const SizedBox(width: 10),
            tile(Icons.videocam_rounded, 'Video', 'video', availability.acceptingVideoCalls, (v) => _set(context, video: v)),
            const SizedBox(width: 10),
            tile(Icons.chat_bubble_rounded, 'Chat', 'chat', availability.acceptingChats, (v) => _set(context, chats: v)),
          ],
        ),
        if (noCalls && !suspended) const _Note(icon: Icons.phone_disabled_outlined, text: 'Calls are off. People can still find you and chat.'),
      ],
    );
  }

  Future<void> _set(
    BuildContext context, {
    bool? audio,
    bool? video,
    bool? chats,
  }) async {
    final error =
        await console.setAvailability(audio: audio, video: video, chats: chats);
    if (error != null && context.mounted) AppSnackbar.error(context, error);
  }
}

/// One quiet line under a section: an icon and a short sentence. Replaces the
/// paragraph-length warnings the screen used to carry.
class _Note extends StatelessWidget {
  const _Note({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Row(
          children: [
            Icon(icon, size: 16, color: AppColors.textSecondary),
            const SizedBox(width: 8),
            Expanded(child: Text(text, style: AppTextStyles.caption)),
          ],
        ),
      );
}

/// A section heading with an optional quiet hint on the right.
class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text, {this.trailing});
  final String text;
  final String? trailing;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 12, left: 2, right: 2),
        child: Row(
          children: [
            Text(text, style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w700, fontSize: 16)),
            const Spacer(),
            if (trailing != null) Text(trailing!, style: AppTextStyles.caption),
          ],
        ),
      );
}

/// One way to be reached — audio, video or chat — as a square tile. The whole
/// tile is the switch: on, it fills with the brand green and the call waves
/// light up in its corner; off, it sits flat on the page.
class _ChannelTile extends StatelessWidget {
  const _ChannelTile({
    required this.icon,
    required this.label,
    required this.earn,
    required this.per,
    required this.on,
    required this.onChanged,
  });

  final IconData icon;
  final String label;

  /// Her cut per block — never the user's price. Null when unpriced.
  final int? earn;
  final String per;
  final bool on;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    final d = still ? Duration.zero : const Duration(milliseconds: 320);
    final fg = on ? Colors.white : AppColors.textPrimary;
    final soft = on ? Colors.white.withValues(alpha: 0.78) : AppColors.textSecondary;
    final detail = switch (earn) {
      null => Text('Not offered', style: AppTextStyles.caption.copyWith(color: soft)),
      0 => Text('Free', style: AppTextStyles.caption.copyWith(color: soft)),
      final e => Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Coin(size: 12),
            const SizedBox(width: 4),
            Flexible(
              child: Text('$e / $per',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTextStyles.caption.copyWith(color: on ? Colors.white : AppColors.goldText, fontWeight: FontWeight.w700)),
            ),
          ],
        ),
    };

    return Semantics(
      toggled: on,
      button: true,
      label: '$label ${on ? 'on' : 'off'}',
      excludeSemantics: true,
      child: _Pressable(
        onTap: onChanged == null
            ? null
            : () {
                HapticFeedback.lightImpact();
                onChanged!(!on);
              },
        child: AnimatedContainer(
          duration: d,
          curve: Curves.easeOutCubic,
          height: 132,
          decoration: BoxDecoration(
            gradient: on ? AppColors.brandGradient : null,
            color: on ? null : AppColors.surface,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: on ? Colors.transparent : AppColors.fieldBorder),
            boxShadow: on ? [BoxShadow(color: AppColors.brand.withValues(alpha: 0.32), blurRadius: 16, offset: const Offset(0, 6))] : const [],
          ),
          clipBehavior: Clip.antiAlias,
          child: Stack(
            children: [
              if (on)
                const Positioned.fill(
                  child: SignalWaves(color: Colors.white, rings: 3, spacing: 18, strokeWidth: 5, opacity: 0.22, origin: Alignment(1.4, -1.4)),
                ),
              Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        AnimatedContainer(
                          duration: d,
                          width: 38,
                          height: 38,
                          decoration: BoxDecoration(
                            color: on ? Colors.white.withValues(alpha: 0.2) : AppColors.field,
                            shape: BoxShape.circle,
                          ),
                          child: Icon(icon, size: 19, color: fg),
                        ),
                        const Spacer(),
                        // A status light: lit when on.
                        AnimatedContainer(
                          duration: d,
                          width: 10,
                          height: 10,
                          decoration: BoxDecoration(
                            color: on ? Colors.white : Colors.transparent,
                            shape: BoxShape.circle,
                            border: Border.all(color: on ? Colors.white : AppColors.fieldBorder, width: 2),
                          ),
                        ),
                      ],
                    ),
                    const Spacer(),
                    Text(label, style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w700, color: fg)),
                    const SizedBox(height: 2),
                    detail,
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _RowDivider extends StatelessWidget {
  const _RowDivider();

  @override
  Widget build(BuildContext context) => Divider(height: 1, indent: 68, endIndent: 16, color: AppColors.divider);
}

/// One studio row: icon chip, title, one value, and a chevron. A green dot
/// replaces the chevron on the ones that need doing.
class _Action extends StatelessWidget {
  const _Action({required this.icon, required this.title, required this.value, required this.onTap, this.attention = false});

  final IconData icon;
  final String title;
  final String value;
  final VoidCallback onTap;
  final bool attention;

  @override
  Widget build(BuildContext context) => _Pressable(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 14, 14),
          child: Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(color: AppColors.accent, borderRadius: BorderRadius.circular(13)),
                child: Icon(icon, size: 20, color: AppColors.roseText),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w600)),
                    const SizedBox(height: 1),
                    Text(value,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTextStyles.caption.copyWith(color: attention ? AppColors.roseText : null, fontWeight: attention ? FontWeight.w600 : null)),
                  ],
                ),
              ),
              if (attention)
                Container(
                  margin: const EdgeInsets.only(right: 6),
                  width: 8,
                  height: 8,
                  decoration: const BoxDecoration(color: AppColors.brand, shape: BoxShape.circle),
                ),
              Icon(Icons.chevron_right_rounded, color: AppColors.textSecondary),
            ],
          ),
        ),
      );
}

/// Presses in slightly under the finger, so every card feels physical.
class _Pressable extends StatefulWidget {
  const _Pressable({required this.child, required this.onTap});
  final Widget child;
  final VoidCallback? onTap;

  @override
  State<_Pressable> createState() => _PressableState();
}

class _PressableState extends State<_Pressable> {
  bool _down = false;

  @override
  Widget build(BuildContext context) => GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        onTapDown: widget.onTap == null ? null : (_) => setState(() => _down = true),
        onTapUp: (_) => setState(() => _down = false),
        onTapCancel: () => setState(() => _down = false),
        child: AnimatedScale(
          duration: const Duration(milliseconds: 120),
          scale: _down ? 0.97 : 1,
          child: AnimatedOpacity(
            duration: const Duration(milliseconds: 150),
            opacity: widget.onTap == null ? 0.55 : 1,
            child: widget.child,
          ),
        ),
      );
}
