import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/call_controller.dart';
import '../../controllers/discovery_controller.dart';
import '../../controllers/wallet_controller.dart';
import '../../core/motion/blur_fade.dart';
import '../../core/motion/count_up.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/remote_image.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/creator_model.dart';
import '../creator/creator_profile_view.dart';
import '../wallet/topup_view.dart';
import 'widgets/creator_card.dart';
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
    if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 400) {
      _controller.loadMore();
    }
  }

  void _openProfile(String creatorId) {
    Get.to(() => CreatorProfileView(creatorId: creatorId))
        ?.then((_) => _controller.refreshList());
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
      () => CreatorCard(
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
    return Padding(padding: const EdgeInsets.only(bottom: 14), child: card);
  }

  /// One column of the grid: every other creator, starting at [first].
  Widget _column(int first) => SliverList(
        delegate: SliverChildBuilderDelegate(
          (_, j) => _card(first + j * 2),
          childCount: (_controller.creators.length - first + 1) ~/ 2,
        ),
      );

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: AppColors.rose,
        backgroundColor: AppColors.surface,
        onRefresh: _controller.refreshList,
        child: CustomScrollView(
          controller: _scroll,
          // Always scrollable: an empty or one-row result is shorter than the
          // viewport, and with default physics that is precisely the state a
          // pull-to-refresh cannot be started from.
          physics: const AlwaysScrollableScrollPhysics(parent: BouncingScrollPhysics()),
          slivers: [
            SliverToBoxAdapter(child: _Header(wallet: _wallet)),
            SliverToBoxAdapter(
              child: _LiveRail(controller: _controller, onOpen: _openProfile),
            ),
            PinnedHeaderSliver(child: _FilterBar(controller: _controller)),
            Obx(() {
              if (_controller.loading.value && _controller.creators.isEmpty) {
                return const _SkeletonGrid();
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
                        icon: quiet ? Icons.nightlight_round : Icons.search_off_rounded,
                        title: quiet ? 'No one is live right now' : 'No one matches that',
                        message: quiet
                            ? 'Call someone later, or browse everyone now.'
                            : plain
                                ? 'Nobody is listed yet. Check back soon.'
                                : 'Try widening your filters.',
                        actionLabel: quiet ? 'See everyone' : (plain ? null : 'Clear filters'),
                        onAction: quiet ? () => _controller.selectChip('popular') : _controller.clearFilters,
                      ),
                    ),
                  ),
                );
              }
              // Two independent columns, the right one set lower: the offset
              // gives the grid an editorial rhythm a flat grid doesn't have,
              // and every card shares one aspect ratio so they never drift.
              _controller.creators.length; // subscribe the Obx to the list
              return SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                sliver: SliverCrossAxisGroup(
                  slivers: [
                    _column(0),
                    const SliverConstrainedCrossAxis(maxExtent: 14, sliver: SliverToBoxAdapter()),
                    SliverPadding(
                      padding: const EdgeInsets.only(top: 44),
                      sliver: _column(1),
                    ),
                  ],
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
      ),
    );
  }
}

// ── Header ────────────────────────────────────────────────────────────

class _Header extends StatelessWidget {
  const _Header({required this.wallet});
  final WalletController wallet;

  static String _greeting() {
    final h = DateTime.now().hour;
    if (h < 5) return 'Up late';
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }

  @override
  Widget build(BuildContext context) {
    final name = Get.find<AuthController>().user.value?.firstName;
    return BlurFade(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 16, 16, 4),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(_greeting(), style: AppTextStyles.caption.copyWith(fontSize: 13)),
                  const SizedBox(height: 2),
                  Text(
                    (name == null || name.isEmpty) ? 'Hello there' : name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTextStyles.heading.copyWith(fontSize: 30),
                  ),
                ],
              ),
            ),
            _BalancePill(wallet: wallet),
          ],
        ),
      ),
    );
  }
}

/// Coins, in ink rather than rose: the one dark object in the header, so it
/// reads as the wallet and not as another button asking to be pressed.
class _BalancePill extends StatelessWidget {
  const _BalancePill({required this.wallet});
  final WalletController wallet;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => Get.to(() => const TopupView())?.then((_) => wallet.load()),
      child: Container(
        padding: const EdgeInsets.fromLTRB(10, 8, 14, 8),
        decoration: BoxDecoration(
          // Ink on paper; on the dark palette ink would vanish into the
          // background, so it becomes a raised surface with an edge.
          color: AppColors.dark ? AppColors.field : AppColors.violet,
          border: AppColors.dark ? Border.all(color: AppColors.fieldBorder) : null,
          borderRadius: BorderRadius.circular(22),
          boxShadow: [
            BoxShadow(color: AppColors.violet.withValues(alpha: 0.22), blurRadius: 16, offset: const Offset(0, 6)),
          ],
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              height: 24,
              width: 24,
              decoration: const BoxDecoration(color: AppColors.rose, shape: BoxShape.circle),
              child: const Icon(Icons.bolt_rounded, color: Colors.white, size: 16),
            ),
            const SizedBox(width: 8),
            Obx(
              () => CountUp(
                value: wallet.balance.value,
                style: AppTextStyles.figure.copyWith(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w600),
              ),
            ),
            const SizedBox(width: 6),
            Icon(Icons.add_rounded, size: 16, color: Colors.white.withValues(alpha: 0.6)),
          ],
        ),
      ),
    );
  }
}

// ── Live now ──────────────────────────────────────────────────────────

/// Who you could reach this second, as a row of portraits ringed in a slowly
/// turning rose sweep. Drawn from the page already loaded — no extra request —
/// and hidden when the grid itself is already "online only".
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
                padding: const EdgeInsets.only(top: 16),
                child: SizedBox(
                  height: 96,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    physics: const BouncingScrollPhysics(),
                    itemCount: live.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 14),
                    itemBuilder: (_, i) => BlurFade(
                      delay: Duration(milliseconds: 80 + 50 * math.min(i, 6)),
                      offset: 0,
                      child: _LiveAvatar(creator: live[i], onTap: () => onOpen(live[i].id)),
                    ),
                  ),
                ),
              ),
      );
    });
  }
}

class _LiveAvatar extends StatefulWidget {
  const _LiveAvatar({required this.creator, required this.onTap});

  final CreatorSummary creator;
  final VoidCallback onTap;

  @override
  State<_LiveAvatar> createState() => _LiveAvatarState();
}

class _LiveAvatarState extends State<_LiveAvatar> with SingleTickerProviderStateMixin {
  late final AnimationController _spin = AnimationController(vsync: this, duration: const Duration(seconds: 6));
  bool _down = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.of(context).disableAnimations) {
      _spin.stop();
    } else if (!_spin.isAnimating) {
      _spin.repeat();
    }
  }

  @override
  void dispose() {
    _spin.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.creator;
    return GestureDetector(
      onTapDown: (_) => setState(() => _down = true),
      onTapUp: (_) => setState(() => _down = false),
      onTapCancel: () => setState(() => _down = false),
      onTap: widget.onTap,
      child: AnimatedScale(
        scale: _down ? 0.92 : 1,
        duration: const Duration(milliseconds: 200),
        curve: const Cubic(0.16, 1, 0.3, 1),
        child: SizedBox(
          width: 68,
          child: Column(
            children: [
              SizedBox(
                height: 68,
                width: 68,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    RotationTransition(
                      turns: _spin,
                      child: const DecoratedBox(
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          gradient: SweepGradient(
                            colors: [AppColors.brand, AppColors.plum, Color(0xFFFFB3C6), AppColors.brand],
                            stops: [0, 0.4, 0.75, 1],
                          ),
                        ),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.all(2.5),
                      child: DecoratedBox(
                        decoration: BoxDecoration(color: AppColors.background, shape: BoxShape.circle),
                        child: Padding(
                          padding: const EdgeInsets.all(2.5),
                          child: ClipOval(
                            child: RemoteImage(url: c.profilePhotoUrl, cacheKey: c.id, fallbackInitials: c.initials),
                          ),
                        ),
                      ),
                    ),
                    Positioned(
                      right: 3,
                      bottom: 3,
                      child: Container(
                        height: 14,
                        width: 14,
                        decoration: BoxDecoration(
                          color: AppColors.success,
                          shape: BoxShape.circle,
                          border: Border.all(color: AppColors.background, width: 2.5),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              Text(
                c.label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppTextStyles.caption.copyWith(color: AppColors.textPrimary, fontWeight: FontWeight.w500),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ── Filter bar ────────────────────────────────────────────────────────

/// The one-choice row. Online first, because "who can I reach right now" is
/// the question people actually open this screen with.
const _chips = [
  (key: DiscoveryController.onlineChip, label: 'Online'),
  (key: 'popular', label: 'Popular'),
  (key: 'new', label: 'New'),
  (key: 'price', label: 'Price'),
];

/// A segmented control whose white thumb slides to the picked answer, pinned
/// to the top while the grid scrolls under it.
class _FilterBar extends StatelessWidget {
  const _FilterBar({required this.controller});
  final DiscoveryController controller;

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    return ColoredBox(
      color: AppColors.background,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 10),
        child: Obx(() {
          final filters = controller.filters.value;
          final extra = filters.activeCount - (filters.onlineOnly ? 1 : 0);
          final active = _chips.indexWhere((c) => c.key == controller.activeChip);
          return Row(
            children: [
              Expanded(
                child: Container(
                  height: 44,
                  padding: const EdgeInsets.all(4),
                  decoration: BoxDecoration(
                    color: AppColors.field,
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: LayoutBuilder(builder: (_, box) {
                    final slot = box.maxWidth / _chips.length;
                    return Stack(
                      children: [
                        AnimatedPositioned(
                          duration: still ? Duration.zero : const Duration(milliseconds: 420),
                          curve: const Cubic(0.34, 1.3, 0.64, 1),
                          left: slot * math.max(active, 0),
                          top: 0,
                          bottom: 0,
                          width: slot,
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              color: AppColors.surface,
                              borderRadius: BorderRadius.circular(12),
                              boxShadow: [
                                BoxShadow(color: AppColors.plum.withValues(alpha: 0.10), blurRadius: 10, offset: const Offset(0, 3)),
                              ],
                            ),
                          ),
                        ),
                        Row(
                          children: [
                            for (var i = 0; i < _chips.length; i++)
                              Expanded(
                                child: GestureDetector(
                                  behavior: HitTestBehavior.opaque,
                                  onTap: () {
                                    if (i != active) HapticFeedback.selectionClick();
                                    controller.selectChip(_chips[i].key);
                                  },
                                  child: Center(
                                    child: AnimatedDefaultTextStyle(
                                      duration: const Duration(milliseconds: 220),
                                      style: TextStyle(
                                        fontFamily: AppTextStyles.sans,
                                        fontSize: 13,
                                        fontWeight: FontWeight.w600,
                                        color: i == active ? AppColors.roseText : AppColors.textSecondary,
                                      ),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          if (i == 0) ...[
                                            Container(
                                              height: 6,
                                              width: 6,
                                              decoration: const BoxDecoration(color: AppColors.success, shape: BoxShape.circle),
                                            ),
                                            const SizedBox(width: 5),
                                          ],
                                          Text(_chips[i].label),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ],
                    );
                  }),
                ),
              ),
              const SizedBox(width: 8),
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
                    height: 44,
                    width: 44,
                    decoration: BoxDecoration(
                      color: extra > 0 ? AppColors.accent : AppColors.field,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Icon(Icons.tune_rounded,
                        size: 20, color: extra > 0 ? AppColors.roseText : AppColors.textPrimary),
                  ),
                ),
              ),
            ],
          );
        }),
      ),
    );
  }
}

// ── Loading ───────────────────────────────────────────────────────────

/// The grid's own silhouette, with a light sweeping across it — so the first
/// load already shows the shape of what's coming instead of a spinner.
class _SkeletonGrid extends StatefulWidget {
  const _SkeletonGrid();

  @override
  State<_SkeletonGrid> createState() => _SkeletonGridState();
}

class _SkeletonGridState extends State<_SkeletonGrid> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400))..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Widget _tile() => Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: AspectRatio(
          aspectRatio: CreatorCard.aspectRatio,
          child: DecoratedBox(
            decoration: BoxDecoration(color: AppColors.field, borderRadius: BorderRadius.circular(24)),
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
              colors: [AppColors.field, AppColors.dark ? const Color(0xFF3A2A31) : const Color(0xFFFFF6F8), AppColors.field],
            ).createShader(rect);
          },
          child: child,
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Column(children: [_tile(), _tile()])),
              const SizedBox(width: 14),
              Expanded(child: Padding(padding: const EdgeInsets.only(top: 44), child: Column(children: [_tile(), _tile()]))),
            ],
          ),
        ),
      ),
    );
  }
}
