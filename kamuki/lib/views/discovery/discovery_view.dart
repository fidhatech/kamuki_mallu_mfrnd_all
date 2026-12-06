import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/call_controller.dart';
import '../../controllers/discovery_controller.dart';
import '../../controllers/wallet_controller.dart';
import '../../core/motion/blur_fade.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/remote_image.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/creator_model.dart';
import '../creator/creator_profile_view.dart';
import '../wallet/topup_view.dart';
import '../../controllers/home_shell_controller.dart';
import '../../data/models/user_model.dart';
import '../../data/repositories/media_repository.dart';
import '../home/home_tab.dart';
import 'widgets/creator_list_tile.dart';
import '../../core/widgets/coin.dart';
import 'widgets/creator_filter_sheet.dart';

/// Discovery — the user app's home screen.
///
/// Page one is re-fetched whenever the screen regains focus. That is not
/// belt-and-braces: `online` is computed from the API server's in-memory
/// presence map at the instant the request is handled, nothing pushes a
/// change, and a creator who was online thirty seconds ago may not be now.
class DiscoveryView extends StatefulWidget {
  const DiscoveryView({super.key});

  @override
  State<DiscoveryView> createState() => _DiscoveryViewState();
}

class _DiscoveryViewState extends State<DiscoveryView>
    with WidgetsBindingObserver {
  final DiscoveryController _controller = Get.find<DiscoveryController>();
  final WalletController _wallet = Get.find<WalletController>();
  final CallController _call = Get.find<CallController>();
  final ScrollController _scroll = ScrollController();

  /// Whether the hero has scrolled out from under the status bar, which is
  /// when the strip behind the status bar stops being brand gradient.
  final ValueNotifier<bool> _heroGone = ValueNotifier(false);
  final GlobalKey _heroKey = GlobalKey();

  /// Cards that have already made their entrance. A card scrolled off and back
  /// is rebuilt by the sliver, and must not fade in a second time; a new
  /// filter clears this so the fresh result set arrives as one sequence.
  final Set<String> _revealed = {};
  late final Worker _filtersWorker;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scroll.addListener(_onScroll);
    _filtersWorker = ever(_controller.filters, (_) => _revealed.clear());
    afterBuild(_wallet.load);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _filtersWorker.dispose();
    _scroll
      ..removeListener(_onScroll)
      ..dispose();
    _heroGone.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Coming back from the background is exactly when presence is stalest.
    if (state == AppLifecycleState.resumed) {
      _controller.refreshList();
      _wallet.load();
    }
  }

  void _onScroll() {
    final hero = _heroKey.currentContext?.size?.height ?? 220;
    final gone = _scroll.position.pixels > hero - 8;
    if (_heroGone.value != gone) _heroGone.value = gone;
    if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 400) {
      _controller.loadMore();
    }
  }

  void _openProfile(String creatorId) {
    Get.to(
      () => CreatorProfileView(creatorId: creatorId),
    )?.then((_) => _controller.refreshList());
  }

  /// Calling straight from a card. The card knows the creator's rate and which
  /// call types they accept, but not whether *this* viewer may start one — so
  /// the tap asks the server and then does the single thing the verdict allows.
  /// Switching on the answer is what keeps us from offering credits to someone
  /// who needs a subscription, or to someone who has been blocked.
  Future<void> _startCall(CreatorSummary creator, String type) async {
    if (_controller.preparingCall.value != null) return;
    final plan = await _controller.prepareCall(creator.id, type);
    if (!mounted) return;

    switch (plan.kind) {
      case CardCallKind.start:
        await _call.startCallWithCreator(
          creatorId: creator.id,
          name: plan.name ?? creator.label,
          type: type,
          rate: plan.rate ?? creator.pricing.rateFor(type) ?? 0,
          blockSeconds: creator.pricing.blockFor(type),
        );
        break;
      case CardCallKind.subscribe:
        // The subscribe sheet lives on the profile, next to the price and what
        // else it unlocks. Dropping the user there beats a modal with no
        // context.
        AppSnackbar.error(context, plan.message ?? 'Subscribers only.');
        _openProfile(creator.id);
        break;
      case CardCallKind.topUp:
        AppSnackbar.error(context, plan.message ?? 'Not enough coins.');
        Get.to(() => const TopupView())?.then((_) => _wallet.load());
        break;
      case CardCallKind.unavailable:
      case CardCallKind.failed:
        AppSnackbar.error(context, plan.message ?? 'Not available right now.');
        break;
      case CardCallKind.gone:
        // Blocked or suspended: the row simply disappears, with no
        // explanation — saying more is a safety problem.
        _controller.removeCreator(creator.id);
        break;
    }
  }

  Widget _card(int i) {
    final creator = _controller.creators[i];
    // Its own Obx: only the button being checked rebuilds, not the grid.
    Widget card = Obx(
      () => CreatorListTile(
        creator: creator,
        preparing: _controller.preparingTypeFor(creator.id),
        onCall: (type) => _startCall(creator, type),
        onTap: () => _openProfile(creator.id),
      ),
    );
    if (_revealed.add(creator.id)) {
      // The first screenful arrives as one sequence; anything scrolled into
      // view later simply comes into focus as it appears.
      card = BlurFade(
        key: ValueKey('in-${creator.id}'),
        delay: Duration(milliseconds: i < 8 ? 60 * i : 0),
        offset: 18,
        child: card,
      );
    }
    return card;
  }

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.of(context).padding.top;
    return Column(
      children: [
        // The status bar strip: brand colour while the hero is beneath it,
        // page colour once the pinned filter bar is.
        ValueListenableBuilder<bool>(
          valueListenable: _heroGone,
          builder: (_, gone, __) => AnimatedContainer(
            duration: const Duration(milliseconds: 220),
            height: top,
            decoration: BoxDecoration(
              color: gone ? AppColors.background : null,
              gradient: gone
                  ? null
                  : const LinearGradient(
                      colors: [Color(0xFFFF3D7F), Color(0xFFD1127A)],
                    ),
            ),
          ),
        ),
        Expanded(
          child: MediaQuery.removePadding(
            context: context,
            removeTop: true,
            child: _body(),
          ),
        ),
      ],
    );
  }

  Widget _body() {
    return RefreshIndicator(
      color: AppColors.rose,
      backgroundColor: AppColors.surface,
      onRefresh: _controller.refreshList,
      child: CustomScrollView(
        controller: _scroll,
        // Always scrollable: an empty or one-row result is shorter than the
        // viewport, and with default physics that is precisely the state a
        // pull-to-refresh cannot be started from.
        physics: const AlwaysScrollableScrollPhysics(
          parent: BouncingScrollPhysics(),
        ),
        slivers: [
          SliverToBoxAdapter(
            child: _Hero(
              key: _heroKey,
              wallet: _wallet,
              controller: _controller,
            ),
          ),
          SliverToBoxAdapter(
            child: _LiveRail(controller: _controller, onOpen: _openProfile),
          ),
          PinnedHeaderSliver(child: _FilterBar(controller: _controller)),
          Obx(() {
            if (_controller.loading.value && _controller.creators.isEmpty) {
              return const _SkeletonList();
            }
            if (_controller.error.value != null &&
                _controller.creators.isEmpty) {
              return SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: ErrorStateView(
                    message: _controller.error.value!,
                    onRetry: _controller.refreshList,
                  ),
                ),
              );
            }
            if (_controller.isEmpty) {
              final f = _controller.filters.value;
              final plain = f.isDefault;
              // "Online" with nothing else set, and no one live: that's not
              // a filter to widen, it's a quiet moment — point at everyone.
              final quiet = !plain && f.copyWith(onlineOnly: false).isDefault;
              return SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: BlurFade(
                    child: EmptyState(
                      icon: quiet
                          ? Icons.nightlight_round
                          : Icons.search_off_rounded,
                      title: quiet
                          ? 'No one is live right now'
                          : 'No one matches that',
                      message: quiet
                          ? 'Call someone later, or browse everyone now.'
                          : plain
                          ? 'Nobody is listed yet. Check back soon.'
                          : 'Try widening your filters.',
                      actionLabel: quiet
                          ? 'See everyone'
                          : (plain ? null : 'Clear filters'),
                      onAction: quiet
                          ? () => _controller.selectChip('popular')
                          : _controller.clearFilters,
                    ),
                  ),
                ),
              );
            }
            // One creator per row: a wide card with the portrait beside the
            // details and a rate on every call button.
            return SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
              sliver: SliverList.separated(
                itemCount: _controller.creators.length,
                separatorBuilder: (_, __) => const SizedBox(height: 12),
                itemBuilder: (_, i) => _card(i),
              ),
            );
          }),
          SliverToBoxAdapter(
            child: Obx(
              () => PagingFooter(
                loading: _controller.loadingMore.value,
                hasMore: _controller.hasMore,
              ),
            ),
          ),
          const SliverToBoxAdapter(child: SizedBox(height: 110)),
        ],
      ),
    );
  }
}

// ── Hero header ───────────────────────────────────────────────────────

/// The brand-gradient block at the top of home: who you are, what you hold,
/// and how many people you could reach this second.
class _Hero extends StatelessWidget {
  const _Hero({super.key, required this.wallet, required this.controller});
  final WalletController wallet;
  final DiscoveryController controller;

  static String _greeting() {
    final h = DateTime.now().hour;
    if (h < 5) return 'Up late';
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }

  @override
  Widget build(BuildContext context) {
    return BlurFade(
      child: Container(
        padding: const EdgeInsets.fromLTRB(20, 14, 16, 22),
        decoration: BoxDecoration(
          gradient: AppColors.auroraGradient,
          borderRadius: const BorderRadius.vertical(
            bottom: Radius.circular(32),
          ),
          boxShadow: [
            BoxShadow(
              color: AppColors.rose.withValues(alpha: 0.28),
              blurRadius: 24,
              offset: const Offset(0, 10),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                // Obx: the tabs sit in an IndexedStack and are never rebuilt,
                // so without it an edited name or photo never reaches home.
                Obx(() {
                  final user = Get.find<AuthController>().user.value;
                  return _MeAvatar(
                    user: user,
                    onTap: () {
                      if (Get.isRegistered<HomeShellController>()) {
                        Get.find<HomeShellController>().go(HomeTab.profile);
                      }
                    },
                  );
                }),
                const SizedBox(width: 12),
                Expanded(
                  child: Obx(() {
                    final name =
                        Get.find<AuthController>().user.value?.firstName;
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _greeting(),
                          style: TextStyle(
                            fontFamily: AppTextStyles.sans,
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: Colors.white.withValues(alpha: 0.82),
                          ),
                        ),
                        Text(
                          (name == null || name.isEmpty) ? 'Hello there' : name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.wordmark.copyWith(
                            fontSize: 24,
                            height: 1.15,
                          ),
                        ),
                      ],
                    );
                  }),
                ),
                _BalancePill(wallet: wallet),
              ],
            ),
            const SizedBox(height: 22),
            Text(
              'Who do you want\nto talk to today?',
              style: AppTextStyles.wordmark.copyWith(
                fontSize: 26,
                height: 1.2,
                letterSpacing: -0.3,
              ),
            ),
            const SizedBox(height: 12),
            Obx(() {
              final live = controller.creators.where((c) => c.online).length;
              return Container(
                padding: const EdgeInsets.fromLTRB(10, 6, 12, 6),
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(
                    color: Colors.white.withValues(alpha: 0.22),
                  ),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      height: 8,
                      width: 8,
                      decoration: const BoxDecoration(
                        color: Color(0xFF3DDC84),
                        shape: BoxShape.circle,
                      ),
                    ),
                    const SizedBox(width: 7),
                    Text(
                      live == 0 ? 'Browse everyone' : '$live online now',
                      style: const TextStyle(
                        fontFamily: AppTextStyles.sans,
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                        color: Colors.white,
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
}

/// The signed-in account's own photo, resolved by id like every other photo.
class _MeAvatar extends StatefulWidget {
  const _MeAvatar({required this.user, required this.onTap});
  final UserModel? user;
  final VoidCallback onTap;

  @override
  State<_MeAvatar> createState() => _MeAvatarState();
}

class _MeAvatarState extends State<_MeAvatar> {
  String? _url;

  @override
  void initState() {
    super.initState();
    _resolve();
  }

  @override
  void didUpdateWidget(covariant _MeAvatar old) {
    super.didUpdateWidget(old);
    if (old.user?.profilePhotoId != widget.user?.profilePhotoId) {
      _url = null;
      _resolve();
    }
  }

  Future<void> _resolve() async {
    final id = widget.user?.profilePhotoId;
    if (id == null || id.isEmpty) return;
    try {
      final ref = await Get.find<MediaRepository>().viewUrl(id);
      if (mounted) setState(() => _url = ref.url.isEmpty ? null : ref.url);
    } catch (_) {
      // No photo, or it's gone — the monogram is enough.
    }
  }

  @override
  Widget build(BuildContext context) {
    final initials = widget.user?.initials ?? '';
    return GestureDetector(
      onTap: widget.onTap,
      child: Container(
        height: 48,
        width: 48,
        padding: const EdgeInsets.all(2),
        decoration: const BoxDecoration(
          shape: BoxShape.circle,
          border: Border.fromBorderSide(
            BorderSide(color: Colors.white, width: 2),
          ),
        ),
        child: ClipOval(
          child: RemoteImage(
            url: _url,
            cacheKey: widget.user?.profilePhotoId,
            width: 44,
            height: 44,
            fallbackInitials: initials.isEmpty ? '?' : initials,
          ),
        ),
      ),
    );
  }
}

/// Coins, in gold on glass: the wallet, sitting on the gradient.
class _BalancePill extends StatelessWidget {
  const _BalancePill({required this.wallet});
  final WalletController wallet;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => Get.to(() => const TopupView())?.then((_) => wallet.load()),
      child: Container(
        padding: const EdgeInsets.fromLTRB(8, 7, 12, 7),
        decoration: BoxDecoration(
          color: AppColors.violet.withValues(alpha: 0.42),
          border: Border.all(color: Colors.white.withValues(alpha: 0.2)),
          borderRadius: BorderRadius.circular(22),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Coin(size: 22),
            const SizedBox(width: 7),
            Obx(
              () => GoldFigure(
                wallet.balance.value,
                count: true,
                style: AppTextStyles.figure.copyWith(
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            const SizedBox(width: 5),
            Icon(
              Icons.add_circle_rounded,
              size: 17,
              color: Colors.white.withValues(alpha: 0.85),
            ),
          ],
        ),
      ),
    );
  }
}

// ── Live now ──────────────────────────────────────────────────────────

/// Who you could reach this second, as a row of portrait story cards. Drawn
/// from the page already loaded — no extra request — and hidden when the list
/// itself is already "online only".
class _LiveRail extends StatelessWidget {
  const _LiveRail({required this.controller, required this.onOpen});

  final DiscoveryController controller;
  final void Function(String id) onOpen;

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    return Obx(() {
      final live = controller.activeChip == DiscoveryController.onlineChip
          ? const <CreatorSummary>[]
          : controller.creators.where((c) => c.online).take(12).toList();
      return AnimatedSize(
        duration: still ? Duration.zero : const Duration(milliseconds: 420),
        curve: const Cubic(0.16, 1, 0.3, 1),
        alignment: Alignment.topCenter,
        child: live.isEmpty
            ? const SizedBox(width: double.infinity)
            : Padding(
                padding: const EdgeInsets.only(top: 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const _SectionTitle(
                      icon: Icons.bolt_rounded,
                      title: 'Live now',
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      height: 150,
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        physics: const BouncingScrollPhysics(),
                        itemCount: live.length,
                        separatorBuilder: (_, __) => const SizedBox(width: 12),
                        itemBuilder: (_, i) => BlurFade(
                          delay: Duration(
                            milliseconds: 80 + 50 * math.min(i, 6),
                          ),
                          offset: 0,
                          child: _LiveStory(
                            creator: live[i],
                            onTap: () => onOpen(live[i].id),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
      );
    });
  }
}

class _LiveStory extends StatefulWidget {
  const _LiveStory({required this.creator, required this.onTap});

  final CreatorSummary creator;
  final VoidCallback onTap;

  @override
  State<_LiveStory> createState() => _LiveStoryState();
}

class _LiveStoryState extends State<_LiveStory> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final c = widget.creator;
    return GestureDetector(
      onTapDown: (_) => setState(() => _down = true),
      onTapUp: (_) => setState(() => _down = false),
      onTapCancel: () => setState(() => _down = false),
      onTap: widget.onTap,
      child: AnimatedScale(
        scale: _down ? 0.94 : 1,
        duration: const Duration(milliseconds: 200),
        curve: const Cubic(0.16, 1, 0.3, 1),
        child: Container(
          width: 108,
          padding: const EdgeInsets.all(2.5),
          decoration: BoxDecoration(
            gradient: AppColors.brandGradient,
            borderRadius: BorderRadius.circular(20),
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(17.5),
            child: Stack(
              fit: StackFit.expand,
              children: [
                RemoteImage(
                  url: c.profilePhotoUrl,
                  cacheKey: c.id,
                  fallbackInitials: c.initials,
                ),
                DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      stops: const [0.45, 1],
                      colors: [
                        Colors.transparent,
                        AppColors.violet.withValues(alpha: 0.9),
                      ],
                    ),
                  ),
                ),
                Positioned(
                  top: 8,
                  left: 8,
                  child: Container(
                    height: 10,
                    width: 10,
                    decoration: BoxDecoration(
                      color: const Color(0xFF3DDC84),
                      shape: BoxShape.circle,
                      border: Border.all(color: Colors.white, width: 2),
                    ),
                  ),
                ),
                Positioned(
                  left: 8,
                  right: 8,
                  bottom: 8,
                  child: Text(
                    c.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontFamily: AppTextStyles.sans,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: Colors.white,
                    ),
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

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({required this.icon, required this.title});
  final IconData icon;
  final String title;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 20),
    child: Row(
      children: [
        Icon(icon, size: 20, color: AppColors.brand),
        const SizedBox(width: 6),
        Text(
          title,
          style: AppTextStyles.subheading.copyWith(fontWeight: FontWeight.w800),
        ),
      ],
    ),
  );
}

// ── Filter bar ────────────────────────────────────────────────────────

/// The one-choice row. Online first, because "who can I reach right now" is
/// the question people actually open this screen with.
const _chips = [
  (key: DiscoveryController.onlineChip, label: 'Online', icon: Icons.circle),
  (key: 'popular', label: 'Popular', icon: Icons.local_fire_department_rounded),
  (key: 'new', label: 'New', icon: Icons.auto_awesome_rounded),
  (key: 'price', label: 'Price', icon: Icons.sell_rounded),
];

/// Pill chips that scroll sideways, pinned to the top while the list scrolls
/// under them, with the full filter sheet behind the button on the right.
class _FilterBar extends StatelessWidget {
  const _FilterBar({required this.controller});
  final DiscoveryController controller;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: AppColors.background,
      child: Obx(() {
        final filters = controller.filters.value;
        final extra = filters.activeCount - (filters.onlineOnly ? 1 : 0);
        final active = controller.activeChip;
        return Padding(
          padding: const EdgeInsets.fromLTRB(0, 12, 16, 12),
          child: Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 40,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.only(left: 16, right: 8),
                    itemCount: _chips.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 8),
                    itemBuilder: (_, i) {
                      final chip = _chips[i];
                      final on = chip.key == active;
                      return GestureDetector(
                        onTap: () {
                          if (!on) HapticFeedback.selectionClick();
                          controller.selectChip(chip.key);
                        },
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 240),
                          curve: Curves.easeOutCubic,
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          decoration: BoxDecoration(
                            gradient: on ? AppColors.brandGradient : null,
                            color: on ? null : AppColors.surface,
                            borderRadius: BorderRadius.circular(20),
                            border: on
                                ? null
                                : Border.all(color: AppColors.fieldBorder),
                            boxShadow: on
                                ? [
                                    BoxShadow(
                                      color: AppColors.brand.withValues(
                                        alpha: 0.3,
                                      ),
                                      blurRadius: 10,
                                      offset: const Offset(0, 4),
                                    ),
                                  ]
                                : null,
                          ),
                          alignment: Alignment.center,
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                chip.icon,
                                size: i == 0 ? 8 : 15,
                                color: on
                                    ? Colors.white
                                    : (i == 0
                                          ? AppColors.success
                                          : AppColors.textSecondary),
                              ),
                              const SizedBox(width: 6),
                              Text(
                                chip.label,
                                style: TextStyle(
                                  fontFamily: AppTextStyles.sans,
                                  fontSize: 13,
                                  fontWeight: FontWeight.w700,
                                  color: on
                                      ? Colors.white
                                      : AppColors.textPrimary,
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
                ),
              ),
              GestureDetector(
                onTap: () async {
                  final next = await CreatorFilterSheet.show(context, filters);
                  if (next != null) controller.applyFilters(next);
                },
                child: Badge(
                  isLabelVisible: extra > 0,
                  label: Text('$extra'),
                  backgroundColor: AppColors.rose,
                  child: Container(
                    height: 40,
                    width: 40,
                    decoration: BoxDecoration(
                      color: extra > 0 ? AppColors.accent : AppColors.surface,
                      shape: BoxShape.circle,
                      border: Border.all(color: AppColors.fieldBorder),
                    ),
                    child: Icon(
                      Icons.tune_rounded,
                      size: 19,
                      color: extra > 0
                          ? AppColors.roseText
                          : AppColors.textPrimary,
                    ),
                  ),
                ),
              ),
            ],
          ),
        );
      }),
    );
  }
}

// ── Loading ───────────────────────────────────────────────────────────

/// The list's own silhouette, with a light sweeping across it — so the first
/// load already shows the shape of what's coming instead of a spinner.
class _SkeletonList extends StatefulWidget {
  const _SkeletonList();

  @override
  State<_SkeletonList> createState() => _SkeletonListState();
}

class _SkeletonListState extends State<_SkeletonList>
    with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1400),
  )..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Widget _row() => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: Container(
      height: 118,
      decoration: BoxDecoration(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(22),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    return SliverToBoxAdapter(
      child: AnimatedBuilder(
        animation: _c,
        builder: (_, child) => ShaderMask(
          blendMode: BlendMode.srcATop,
          shaderCallback: (rect) {
            final x = -1.5 + 3 * _c.value;
            return LinearGradient(
              begin: Alignment(x - 0.6, -0.3),
              end: Alignment(x + 0.6, 0.3),
              colors: [
                AppColors.field,
                AppColors.dark
                    ? const Color(0xFF3A2238)
                    : const Color(0xFFFFF5F9),
                AppColors.field,
              ],
            ).createShader(rect);
          },
          child: child,
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
          child: Column(children: [_row(), _row(), _row(), _row()]),
        ),
      ),
    );
  }
}
