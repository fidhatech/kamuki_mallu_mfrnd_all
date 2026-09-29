import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/home_shell_controller.dart';
import '../../controllers/provider_console_controller.dart';
import '../../core/config/app_config.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/provider_profile_model.dart';
import '../home/home_tab.dart';
import 'edit_profile_view.dart';
import 'pricing_view.dart';
import 'subscribers_view.dart';
import 'verification_view.dart';
import 'withdraw_view.dart';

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

          return ListView(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 120),
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              Text('Studio', style: AppTextStyles.heading),
              const SizedBox(height: 3),
              Text(profile.displayName, style: AppTextStyles.subheading),
              const SizedBox(height: 18),
              if (profile.verification.isSuspended)
                _SuspendedBanner(verification: profile.verification),
              _EarningsCard(console: _console),
              const SizedBox(height: 16),
              _AvailabilityCard(console: _console, profile: profile),
              const SizedBox(height: 16),
              Obx(() => _console.mustStayInForeground
                  ? const _ForegroundNotice()
                  : const SizedBox.shrink()),
              const SizedBox(height: 8),
              _Tile(
                icon: Icons.person_outline_rounded,
                title: 'Edit profile',
                subtitle: _profileSubtitle(profile),
                onTap: () => Get.to(() => const EditProfileView()),
              ),
              _Tile(
                icon: Icons.sell_rounded,
                title: 'Rates',
                subtitle: _console.canEditPricing
                    ? 'Audio ${profile.pricing.audioPerMinute} · Video '
                        '${profile.pricing.videoPerMinute} · Chat '
                        '${profile.pricing.chatPerMinute} per minute'
                    : 'Set by the admin team',
                onTap: () => Get.to(() => const PricingView()),
              ),
              _Tile(
                icon: Icons.photo_library_rounded,
                title: 'My posts',
                subtitle: '${profile.stats.contentCount} published',
                // Switches tabs rather than pushing a copy: posting has its own
                // destination now, and a pushed second copy of it would render
                // without the bottom bar while the bar underneath still
                // highlighted Studio.
                onTap: () => Get.find<HomeShellController>().go(HomeTab.social),
              ),
              _Tile(
                icon: Icons.workspace_premium_rounded,
                title: 'Subscribers',
                subtitle: '${profile.stats.subscriberCount} people',
                onTap: () => Get.to(() => const SubscribersView()),
              ),
              _Tile(
                icon: Icons.mic_rounded,
                title: 'Voice verification',
                subtitle: profile.verification.hasVoiceSample
                    ? 'Sample on file'
                    : 'No sample recorded yet',
                onTap: () => Get.to(() => const VerificationView()),
              ),
              _Tile(
                icon: Icons.payments_rounded,
                title: 'Withdraw earnings',
                subtitle: AppConfig.withdrawalsEnabled
                    ? 'Cash out your coins'
                    : 'Not available yet',
                onTap: () => Get.to(() => const WithdrawView()),
              ),
            ],
          );
        }),
      ),
    );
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

class _EarningsCard extends StatelessWidget {
  const _EarningsCard({required this.console});
  final ProviderConsoleController console;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      // Earnings is a tab, not a sub-page: switch to it so the bottom bar
      // follows, rather than stacking a second copy over the Studio tab.
      onTap: () => Get.find<HomeShellController>().go(HomeTab.earnings),
      child: Container(
        padding: const EdgeInsets.all(22),
        decoration: BoxDecoration(
          gradient: AppColors.auroraGradient,
          borderRadius: BorderRadius.circular(26),
          boxShadow: [
            BoxShadow(
              color: AppColors.rose.withOpacity(0.28),
              blurRadius: 26,
              offset: const Offset(0, 12),
            ),
          ],
        ),
        child: Obx(() {
          final earnings = console.earnings.value;
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Your balance',
                  style: TextStyle(
                      color: Colors.white.withOpacity(0.9), fontSize: 13)),
              const SizedBox(height: 8),
              Text('${earnings.balance} coins',
                  style: AppTextStyles.wordmark.copyWith(fontSize: 34)),
              const SizedBox(height: 16),
              Row(
                children: [
                  _Mini(label: 'Calls', value: earnings.totals.calls),
                  _Mini(label: 'Chat', value: earnings.totals.chat),
                  _Mini(label: 'Posts', value: earnings.totals.content),
                  _Mini(label: 'Subs', value: earnings.totals.subscriptions),
                ],
              ),
            ],
          );
        }),
      ),
    );
  }
}

class _Mini extends StatelessWidget {
  const _Mini({required this.label, required this.value});
  final String label;
  final int value;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('$value',
                style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w800,
                    fontSize: 16)),
            Text(label,
                style: TextStyle(
                    color: Colors.white.withOpacity(0.8), fontSize: 11.5)),
          ],
        ),
      );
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
    final noCalls =
        !availability.acceptingAudioCalls && !availability.acceptingVideoCalls;

    // A Material rather than a coloured Container: a SwitchListTile paints its
    // splash on the nearest Material ancestor, and a DecoratedBox in between
    // swallows it — which newer Flutter asserts on rather than just looking
    // wrong.
    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(20),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        child: Column(
          children: [
            SwitchListTile.adaptive(
              contentPadding: EdgeInsets.zero,
              activeColor: AppColors.rose,
              value: availability.acceptingAudioCalls,
              onChanged: suspended ? null : (v) => _set(context, audio: v),
              title: const Text('Accepting audio calls',
                  style: TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text(
                profile.pricing.audioPerMinute <= 0
                    ? 'Voice only · free'
                    : 'Voice only · ${profile.pricing.audioPerMinute} coins a minute',
                style: AppTextStyles.caption,
              ),
            ),
            const Divider(height: 1, color: AppColors.divider),
            SwitchListTile.adaptive(
              contentPadding: EdgeInsets.zero,
              activeColor: AppColors.rose,
              value: availability.acceptingVideoCalls,
              onChanged: suspended ? null : (v) => _set(context, video: v),
              title: const Text('Accepting video calls',
                  style: TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text(
                profile.pricing.videoPerMinute <= 0
                    ? 'Camera on · free'
                    : 'Camera on · ${profile.pricing.videoPerMinute} coins a minute',
                style: AppTextStyles.caption,
              ),
            ),
            const Divider(height: 1, color: AppColors.divider),
            SwitchListTile.adaptive(
              contentPadding: EdgeInsets.zero,
              activeColor: AppColors.rose,
              value: availability.acceptingChats,
              onChanged: suspended ? null : (v) => _set(context, chats: v),
              title: const Text('Accepting chats',
                  style: TextStyle(fontWeight: FontWeight.w700)),
              subtitle: Text('Timed sessions, billed per minute',
                  style: AppTextStyles.caption),
            ),
            if (noCalls && !suspended)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Row(
                  children: [
                    const Icon(Icons.phone_disabled_rounded,
                        size: 16, color: AppColors.coral),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Both call types are off, so nobody can ring you. You '
                        'still appear in discovery and can chat.',
                        style: AppTextStyles.caption,
                      ),
                    ),
                  ],
                ),
              ),
            Obx(() {
              // Detected from what the server echoed back, not assumed: an older
              // backend keeps one combined `acceptingCalls`, and a creator who
              // turns video off deserves to know callers may still see both
              // buttons until it catches up.
              if (console.perCallTypeAvailabilityStored.value) {
                return const SizedBox.shrink();
              }
              return Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Row(
                  children: [
                    const Icon(Icons.cloud_off_rounded,
                        size: 16, color: AppColors.textSecondary),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'This phone is keeping your audio / video choice, but '
                        'the server still stores a single call switch — callers '
                        'may be offered both until it is updated.',
                        style: AppTextStyles.caption,
                      ),
                    ),
                  ],
                ),
              );
            }),
          ],
        ),
      ),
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

/// The honest warning, shown while this phone is not registered for push
/// (no Firebase config in the build, or notifications denied). A socket dies
/// when the OS suspends the app, so without push a backgrounded phone cannot
/// ring.
class _ForegroundNotice extends StatelessWidget {
  const _ForegroundNotice();

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.coral.withOpacity(0.09),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            const Icon(Icons.phonelink_ring_outlined,
                size: 20, color: AppColors.coral),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                'Keep this app open to receive calls. Notifications are off, '
                'so a call can\'t ring this phone while the app is closed or '
                'in the background.',
                style: AppTextStyles.caption,
              ),
            ),
          ],
        ),
      );
}

class _Tile extends StatelessWidget {
  const _Tile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          margin: const EdgeInsets.only(top: 10),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(18),
          ),
          child: Row(
            children: [
              Container(
                height: 42,
                width: 42,
                decoration: BoxDecoration(
                  color: AppColors.rose.withOpacity(0.1),
                  borderRadius: BorderRadius.circular(13),
                ),
                child: Icon(icon, size: 20, color: AppColors.rose),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title,
                        style: AppTextStyles.body
                            .copyWith(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 2),
                    Text(subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTextStyles.caption),
                  ],
                ),
              ),
              const Icon(Icons.arrow_forward_ios_rounded,
                  size: 14, color: AppColors.textSecondary),
            ],
          ),
        ),
      );
}
