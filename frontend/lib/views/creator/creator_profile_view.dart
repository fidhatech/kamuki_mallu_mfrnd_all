import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/call_controller.dart';
import '../../controllers/chat_inbox_controller.dart';
import '../../controllers/creator_profile_controller.dart';
import '../../controllers/wallet_controller.dart';
import '../../core/di/app_binding.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/remote_image.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/creator_model.dart';
import '../chat/chat_thread_view.dart';
import '../content/post_detail_view.dart';
import '../content/widgets/post_card.dart';
import '../wallet/topup_view.dart';
import 'widgets/access_action.dart';
import 'widgets/subscribe_sheet.dart';

/// A creator's profile — and the screen that decides what every button in the
/// app does for this creator.
///
/// `GET /api/creators/{id}` returns four verdicts in one request, and each
/// control renders straight from its own. The app deliberately does not
/// combine them, re-check them, or fall back to comparing a balance against a
/// rate: the server's ordering (unavailable → blocked → subscription →
/// balance) is a product rule, and reproducing it here is how you end up
/// offering to sell credits to someone who has been blocked.
class CreatorProfileView extends StatefulWidget {
  const CreatorProfileView({super.key, required this.creatorId});

  final String creatorId;

  @override
  State<CreatorProfileView> createState() => _CreatorProfileViewState();
}

class _CreatorProfileViewState extends State<CreatorProfileView>
    with WidgetsBindingObserver {
  late final CreatorProfileController _controller =
      AppBinding.creatorProfile(widget.creatorId);
  final CallController _call = Get.find<CallController>();
  final WalletController _wallet = Get.find<WalletController>();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    afterBuild(() => _controller.open(widget.creatorId));
    ever<bool>(_controller.gone, (isGone) {
      // A blocked verdict is not something to explain — leave.
      if (isGone && mounted) Navigator.of(context).maybePop();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Verdicts go stale: presence changes, a subscription lapses, a timed
    // unlock runs out. Re-read rather than trusting what is on screen.
    if (state == AppLifecycleState.resumed) _controller.load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      body: Obx(() {
        final profile = _controller.profile.value;
        if (profile == null) {
          if (_controller.loading.value) {
            return const Center(
                child: CircularProgressIndicator(color: AppColors.rose));
          }
          return SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: ErrorStateView(
                title: 'This creator isn\'t available',
                message: _controller.error.value ??
                    'They may have been removed or are no longer active.',
                onRetry: _controller.load,
              ),
            ),
          );
        }

        return RefreshIndicator(
          color: AppColors.rose,
          onRefresh: _controller.load,
          child: CustomScrollView(
            slivers: [
              _Header(profile: profile, onBlock: _confirmBlock),
              SliverToBoxAdapter(child: _actions(profile)),
              SliverToBoxAdapter(child: _subscriptionCard(profile)),
              if (profile.bio?.isNotEmpty ?? false)
                SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 4, 20, 0),
                    child: Text(profile.bio!, style: AppTextStyles.body),
                  ),
                ),
              SliverToBoxAdapter(child: _stats(profile)),
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(20, 20, 20, 12),
                  child: Row(
                    children: [
                      Text('Posts',
                          style: AppTextStyles.label.copyWith(fontSize: 15)),
                      const SizedBox(width: 8),
                      Text('${profile.stats.contentCount}',
                          style: AppTextStyles.subheading),
                    ],
                  ),
                ),
              ),
              _posts(profile),
              const SliverToBoxAdapter(child: SizedBox(height: 40)),
            ],
          ),
        );
      }),
    );
  }

  // ── Verdict-driven actions ────────────────────────────────────────

  Widget _actions(CreatorProfile profile) {
    final audio = AccessAction.forVerdict(_callVerdict(profile, 'audio'),
        feature: 'audio', verb: 'Audio');
    final video = AccessAction.forVerdict(_callVerdict(profile, 'video'),
        feature: 'video', verb: 'Video');
    final chat = AccessAction.forVerdict(profile.verdict('chat'),
        feature: 'chat', verb: 'Chat');

    final helpers = [audio, video, chat]
        .map((a) => a.helper)
        .whereType<String>()
        .toSet()
        .toList();

    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 18, 20, 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: AccessButton(
                  icon: Icons.call_rounded,
                  action: audio,
                  onTap: () => _runAction(audio, profile, 'audio'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: AccessButton(
                  icon: Icons.videocam_rounded,
                  action: video,
                  primary: true,
                  onTap: () => _runAction(video, profile, 'video'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: AccessButton(
                  icon: Icons.chat_bubble_rounded,
                  action: chat,
                  onTap: () => _runAction(chat, profile, 'chat'),
                ),
              ),
            ],
          ),
          if (helpers.isNotEmpty) ...[
            const SizedBox(height: 10),
            ...helpers.map(
              (h) => Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(Icons.info_outline_rounded,
                        size: 13, color: AppColors.textSecondary),
                    const SizedBox(width: 6),
                    Expanded(child: Text(h, style: AppTextStyles.caption)),
                  ],
                ),
              ),
            ),
          ],
          if (!profile.online && profile.availability.acceptingCalls) ...[
            const SizedBox(height: 6),
            Text(
              '${profile.displayName} is offline — a call won\'t connect until '
              'they open the app.',
              style: AppTextStyles.caption,
            ),
          ],
        ],
      ),
    );
  }

  /// The creator's own per-type switch, applied on top of the server's verdict.
  ///
  /// Audio and video are two switches in the studio, but the backend still
  /// stores one combined `acceptingCalls` — so video can come back `allowed`
  /// for a creator who has video turned off. Refusing it here is honouring the
  /// creator's choice, not second-guessing the access rules: it only ever
  /// turns an allowed verdict into `creator_unavailable`, which is exactly what
  /// the server would answer if it knew, and it never unlocks anything.
  AccessVerdict _callVerdict(CreatorProfile profile, String callType) {
    final verdict = profile.verdict(callType);
    if (profile.availability.acceptsCallType(callType)) return verdict;
    return AccessVerdict(
      allowed: false,
      reason: AccessReason.creatorUnavailable,
      rate: verdict.rate ?? profile.pricing.rateFor(callType),
    );
  }

  void _runAction(
      AccessAction action, CreatorProfile profile, String feature) {
    switch (action.kind) {
      case AccessActionKind.proceed:
        if (feature == 'chat') {
          _openChat(profile);
        } else {
          _startCall(profile, feature);
        }
        break;
      case AccessActionKind.subscribe:
        _openSubscribeSheet(profile);
        break;
      case AccessActionKind.topUp:
        Get.to(() => const TopupView())?.then((_) => _controller.load());
        break;
      case AccessActionKind.leave:
        Navigator.of(context).maybePop();
        break;
      case AccessActionKind.none:
        break;
    }
  }

  void _startCall(CreatorProfile profile, String type) {
    if (!profile.availability.acceptsCallType(type)) return;
    final verdict = profile.verdict(type);
    _call.startCallWithCreator(
      creatorId: profile.id,
      name: profile.displayName,
      type: type,
      rate: verdict.rate ?? profile.pricing.rateFor(type),
    );
  }

  Future<void> _openChat(CreatorProfile profile) async {
    try {
      final inbox = Get.find<ChatInboxController>();
      final thread = await inbox.openThreadWith(profile.id);
      if (!mounted) return;
      Get.to(
        () => ChatThreadView(
          threadId: thread.id,
          peerId: profile.id,
          peerName: profile.displayName,
          chatRatePerMinute:
              profile.verdict('chat').rate ?? profile.pricing.chatPerMinute,
        ),
      );
    } catch (e) {
      if (mounted) AppSnackbar.error(context, 'Couldn\'t open the chat.');
    }
  }

  // ── Subscription ──────────────────────────────────────────────────

  Widget _subscriptionCard(CreatorProfile profile) {
    final sub = profile.subscription;
    // Render `active`, never `status` — a cancelled subscription still grants
    // access until the paid week is up, and an "active" row can already have
    // expired.
    final active = sub?.active ?? false;

    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
      child: GestureDetector(
        onTap: () => _openSubscribeSheet(profile),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            gradient: active ? null : AppColors.brandGradient,
            color: active ? AppColors.surface : null,
            borderRadius: BorderRadius.circular(20),
            border: active
                ? Border.all(color: AppColors.success.withOpacity(0.4))
                : null,
          ),
          child: Row(
            children: [
              Icon(
                active
                    ? Icons.verified_rounded
                    : Icons.workspace_premium_rounded,
                color: active ? AppColors.success : Colors.white,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      active ? 'Subscribed' : 'Subscribe',
                      style: TextStyle(
                        color: active ? AppColors.textPrimary : Colors.white,
                        fontWeight: FontWeight.w800,
                        fontSize: 15,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      active
                          ? (sub!.inGracePeriod
                              ? 'Cancelled — access until it expires'
                              : 'Exclusive posts unlocked')
                          : profile.pricing.subscriptionWeekly <= 0
                              ? 'Free · weekly'
                              : '${profile.pricing.subscriptionWeekly} credits / week',
                      style: TextStyle(
                        color: active
                            ? AppColors.textSecondary
                            : Colors.white.withOpacity(0.9),
                        fontSize: 12.5,
                      ),
                    ),
                  ],
                ),
              ),
              Icon(Icons.arrow_forward_ios_rounded,
                  size: 14,
                  color: active ? AppColors.textSecondary : Colors.white),
            ],
          ),
        ),
      ),
    );
  }

  void _openSubscribeSheet(CreatorProfile profile) {
    SubscribeSheet.show(
      context,
      creatorName: profile.displayName,
      weeklyPrice: profile.pricing.subscriptionWeekly,
      balance: _wallet.balance.value,
      subscription: profile.subscription,
      onSubscribe: () async {
        Navigator.of(context).pop();
        final error = await _controller.subscribe();
        if (!mounted) return;
        if (error != null) {
          AppSnackbar.error(context, error);
        } else {
          AppSnackbar.success(
              context, 'Subscribed to ${profile.displayName}');
        }
      },
      onCancel: () async {
        Navigator.of(context).pop();
        final error = await _controller.cancelSubscription();
        if (!mounted) return;
        if (error != null) AppSnackbar.error(context, error);
      },
      onRenew: () async {
        Navigator.of(context).pop();
        final error = await _controller.renewSubscription();
        if (!mounted) return;
        if (error != null) AppSnackbar.error(context, error);
      },
      onTopUp: () {
        Navigator.of(context).pop();
        Get.to(() => const TopupView())?.then((_) => _controller.load());
      },
    );
  }

  // ── Stats & posts ─────────────────────────────────────────────────

  Widget _stats(CreatorProfile profile) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 18, 20, 0),
        child: Row(
          children: [
            _Stat(
                label: 'Subscribers',
                value: '${profile.stats.subscriberCount}'),
            _Stat(label: 'Posts', value: '${profile.stats.contentCount}'),
            _Stat(
              label: 'Chat',
              value: profile.pricing.chatPerMinute <= 0
                  ? 'Free'
                  : '${profile.pricing.chatPerMinute}/min',
            ),
          ],
        ),
      );

  Widget _posts(CreatorProfile profile) {
    return Obx(() {
      final posts = _controller.posts;
      if (posts.isEmpty) {
        return SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: EmptyState(
              icon: Icons.photo_library_outlined,
              title: 'No posts yet',
              message: '${profile.displayName} hasn\'t published anything.',
              compact: true,
            ),
          ),
        );
      }
      return SliverPadding(
        padding: const EdgeInsets.symmetric(horizontal: 20),
        sliver: SliverGrid(
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 3,
            mainAxisSpacing: 8,
            crossAxisSpacing: 8,
          ),
          delegate: SliverChildBuilderDelegate(
            (_, i) => PostCard(
              post: posts[i],
              compact: true,
              onTap: () => Get.to(
                () => PostDetailView(
                  post: posts[i],
                  onUnlock: _controller.unlock,
                  onSubscribe: () => _openSubscribeSheet(profile),
                ),
              )?.then((_) => _controller.load()),
            ),
            childCount: posts.length,
          ),
        ),
      );
    });
  }

  Future<void> _confirmBlock() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Block this person?'),
        content: const Text(
          'Neither of you will be able to call, chat with, subscribe to or '
          'find the other. You can undo this from settings.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child:
                const Text('Block', style: TextStyle(color: AppColors.error)),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    final error = await _controller.block();
    if (!mounted) return;
    if (error != null) AppSnackbar.error(context, error);
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.profile, required this.onBlock});

  final CreatorProfile profile;
  final VoidCallback onBlock;

  @override
  Widget build(BuildContext context) {
    return SliverAppBar(
      expandedHeight: 280,
      pinned: true,
      backgroundColor: AppColors.background,
      foregroundColor: Colors.white,
      actions: [
        PopupMenuButton<String>(
          icon: const Icon(Icons.more_vert_rounded),
          onSelected: (value) {
            if (value == 'block') onBlock();
          },
          itemBuilder: (_) => const [
            PopupMenuItem(value: 'block', child: Text('Block')),
          ],
        ),
      ],
      flexibleSpace: FlexibleSpaceBar(
        background: Stack(
          fit: StackFit.expand,
          children: [
            RemoteImage(
              url: profile.coverPhotoUrl ?? profile.profilePhotoUrl,
              cacheKey: '${profile.id}-cover',
              fallbackInitials: profile.initials,
            ),
            DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [
                    Colors.black.withOpacity(0.25),
                    Colors.transparent,
                    Colors.black.withOpacity(0.7),
                  ],
                ),
              ),
            ),
            Positioned(
              left: 20,
              right: 20,
              bottom: 18,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  RemoteImage(
                    url: profile.profilePhotoUrl,
                    cacheKey: profile.id,
                    width: 64,
                    height: 64,
                    borderRadius: BorderRadius.circular(20),
                    fallbackInitials: profile.initials,
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          profile.age == null
                              ? profile.displayName
                              : '${profile.displayName}, ${profile.age}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.wordmark.copyWith(fontSize: 24),
                        ),
                        const SizedBox(height: 4),
                        Row(
                          children: [
                            Container(
                              height: 8,
                              width: 8,
                              decoration: BoxDecoration(
                                color: profile.online
                                    ? AppColors.success
                                    : Colors.white54,
                                shape: BoxShape.circle,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text(
                              profile.online ? 'Online now' : 'Offline',
                              style: TextStyle(
                                color: Colors.white.withOpacity(0.9),
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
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

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Container(
          margin: const EdgeInsets.only(right: 10),
          padding: const EdgeInsets.symmetric(vertical: 14),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(16),
          ),
          child: Column(
            children: [
              Text(value,
                  style: AppTextStyles.body
                      .copyWith(fontWeight: FontWeight.w800, fontSize: 16)),
              const SizedBox(height: 2),
              Text(label, style: AppTextStyles.caption),
            ],
          ),
        ),
      );
}
