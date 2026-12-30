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
import '../../core/widgets/state_views.dart';
import '../../data/models/creator_model.dart';
import '../../data/models/house_creators.dart';
import '../../data/repositories/creator_repository.dart';
import '../creator/creator_profile_view.dart';
import '../wallet/topup_view.dart';
import 'widgets/creator_card.dart';
import '../../core/widgets/coin.dart';
import 'widgets/creator_filter_sheet.dart';

/// Discovery — the user app's home screen.
///
/// Only creators who are online right now, with audio, video or chat switched
/// on, are ever listed — offline creators leave the grid rather than greying
/// out. The controller refetches when the server says that set changed; page
/// one is also re-fetched on focus, for whatever changed while we were away.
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
    // House profiles have no server profile to open; tapping one says what
    // ringing her would.
    if (HouseCreators.isHouse(creatorId)) {
      final name = _controller.creators.firstWhereOrNull((c) => c.id == creatorId)?.label ?? 'She';
      AppSnackbar.error(context, HouseCreators.busyMessage(name));
      return;
    }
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
    return card;
  }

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
                final language = f.language;
                // Nobody live is the normal quiet moment, not a mistake to
                // fix — so with no filters there is nothing to press. The list
                // fills itself the moment someone comes online.
                return SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: BlurFade(
                      child: EmptyState(
                        icon: Icons.nightlight_round,
                        title: language == null
                            ? 'No one is live right now'
                            : 'No one is live in ${_languageLabel(language)}',
                        message: f.isDefault
                            ? 'They\'ll appear here the moment someone comes online.'
                            : 'Try another language, or see everyone online.',
                        actionLabel: f.isDefault ? null : 'See everyone online',
                        onAction: f.isDefault ? null : _controller.clearFilters,
                      ),
                    ),
                  ),
                );
              }
              // A plain two-column grid: every card shares one aspect ratio,
              // so each row's pair lines up top and bottom.
              return SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                sliver: SliverGrid(
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 2,
                    mainAxisSpacing: 14,
                    crossAxisSpacing: 14,
                    childAspectRatio: CreatorCard.aspectRatio,
                  ),
                  delegate: SliverChildBuilderDelegate(
                    (_, i) => _card(i),
                    childCount: _controller.creators.length,
                  ),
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

/// Coins, in gold on ink: the one dark object in the header, so it reads as
/// the wallet and not as another button asking to be pressed.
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
            const Coin(size: 24),
            const SizedBox(width: 8),
            Obx(
              () => GoldFigure(wallet.balance.value,
                  count: true, style: AppTextStyles.figure.copyWith(fontSize: 15, fontWeight: FontWeight.w600)),
            ),
            const SizedBox(width: 6),
            Icon(Icons.add_rounded, size: 16, color: Colors.white.withValues(alpha: 0.6)),
          ],
        ),
      ),
    );
  }
}

// ── Filter bar ────────────────────────────────────────────────────────

String _languageLabel(String value) =>
    value.isEmpty ? value : value[0].toUpperCase() + value.substring(1);

/// One row of languages, "Online" (everyone live) first. Every creator listed
/// is online, so the only question left is which language you want to talk in.
/// Scrolls sideways: there are more languages than fit across a phone, and
/// the row pins to the top while the grid scrolls under it.
class _FilterBar extends StatelessWidget {
  const _FilterBar({required this.controller});
  final DiscoveryController controller;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: AppColors.background,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(0, 16, 16, 10),
        child: Obx(() {
          final filters = controller.filters.value;
          final extra = filters.activeCount;
          final active = controller.activeLanguage;
          return Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 44,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.only(left: 16),
                    physics: const BouncingScrollPhysics(),
                    children: [
                      _LanguageChip(
                        label: 'Online',
                        live: true,
                        selected: active == null,
                        onTap: () => controller.selectLanguage(null),
                      ),
                      for (final language in CreatorFilters.languages)
                        _LanguageChip(
                          label: _languageLabel(language),
                          selected: active == language,
                          onTap: () => controller.selectLanguage(language),
                        ),
                    ],
                  ),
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

class _LanguageChip extends StatelessWidget {
  const _LanguageChip({
    required this.label,
    required this.selected,
    required this.onTap,
    this.live = false,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  /// Draws the green "live" dot — on the Online chip only.
  final bool live;

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: GestureDetector(
        onTap: () {
          if (!selected) HapticFeedback.selectionClick();
          onTap();
        },
        child: AnimatedContainer(
          duration: still ? Duration.zero : const Duration(milliseconds: 220),
          padding: const EdgeInsets.symmetric(horizontal: 16),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: selected ? AppColors.surface : AppColors.field,
            borderRadius: BorderRadius.circular(14),
            boxShadow: selected
                ? [
                    BoxShadow(color: AppColors.plum.withValues(alpha: 0.10), blurRadius: 10, offset: const Offset(0, 3)),
                  ]
                : null,
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (live) ...[
                Container(
                  height: 6,
                  width: 6,
                  decoration: const BoxDecoration(color: AppColors.success, shape: BoxShape.circle),
                ),
                const SizedBox(width: 5),
              ],
              Text(
                label,
                style: TextStyle(
                  fontFamily: AppTextStyles.sans,
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: selected ? AppColors.roseText : AppColors.textSecondary,
                ),
              ),
            ],
          ),
        ),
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
              Expanded(child: Column(children: [_tile(), _tile()])),
            ],
          ),
        ),
      ),
    );
  }
}
