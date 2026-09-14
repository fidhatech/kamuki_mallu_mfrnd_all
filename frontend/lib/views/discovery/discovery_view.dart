import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/call_controller.dart';
import '../../controllers/discovery_controller.dart';
import '../../controllers/wallet_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/app_snackbar.dart';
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

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scroll.addListener(_onScroll);
    afterBuild(_wallet.load);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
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
    if (_scroll.position.pixels >=
        _scroll.position.maxScrollExtent - 400) {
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
          rate: plan.rate ?? creator.pricing.rateFor(type),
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
        AppSnackbar.error(context, plan.message ?? 'Not enough credits.');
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

  @override
  Widget build(BuildContext context) {
    final user = Get.find<AuthController>().user.value;

    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: _controller.refreshList,
        child: CustomScrollView(
          controller: _scroll,
          slivers: [
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Hello, ${user?.firstName ?? 'there'} 👋',
                              style: AppTextStyles.heading),
                          const SizedBox(height: 3),
                          Text('Find someone to talk to',
                              style: AppTextStyles.subheading),
                        ],
                      ),
                    ),
                    _BalancePill(wallet: _wallet),
                  ],
                ),
              ),
            ),
            SliverToBoxAdapter(child: _FilterBar(controller: _controller)),
            Obx(() {
              if (_controller.loading.value && _controller.creators.isEmpty) {
                return const SliverToBoxAdapter(child: LoadingState());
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
                return SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: EmptyState(
                      icon: Icons.search_off_rounded,
                      title: 'No one matches that',
                      message: _controller.filters.value.isDefault
                          ? 'Nobody is listed yet. Check back soon.'
                          : 'Try widening your filters.',
                      actionLabel: _controller.filters.value.isDefault
                          ? null
                          : 'Clear filters',
                      onAction: _controller.clearFilters,
                    ),
                  ),
                );
              }
              return SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
                sliver: SliverGrid(
                  gridDelegate:
                      const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 2,
                    mainAxisSpacing: 14,
                    crossAxisSpacing: 14,
                    // Taller than it looks it needs to be: the card now carries
                    // the two call buttons under the name, and a larger system
                    // font must not push them out of the tile.
                    childAspectRatio: 0.58,
                  ),
                  delegate: SliverChildBuilderDelegate(
                    (_, i) {
                      final creator = _controller.creators[i];
                      // Its own Obx: only the pill being checked rebuilds,
                      // rather than the whole grid on every tap.
                      return Obx(
                        () => CreatorCard(
                          creator: creator,
                          preparing:
                              _controller.preparingTypeFor(creator.id),
                          onCall: (type) => _startCall(creator, type),
                          onTap: () => _openProfile(creator.id),
                        ),
                      );
                    },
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

class _BalancePill extends StatelessWidget {
  const _BalancePill({required this.wallet});
  final WalletController wallet;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => Get.to(() => const TopupView()),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          gradient: AppColors.brandGradient,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.bolt_rounded, color: Colors.white, size: 18),
            const SizedBox(width: 6),
            Obx(
              () => Text(
                '${wallet.balance.value}',
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                  fontSize: 15,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FilterBar extends StatelessWidget {
  const _FilterBar({required this.controller});
  final DiscoveryController controller;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
      child: Obx(() {
        final filters = controller.filters.value;
        return Row(
          children: [
            Expanded(
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    _SortChip(
                      label: 'Online',
                      selected: filters.onlineOnly,
                      onTap: () => controller.applyFilters(
                        filters.copyWith(onlineOnly: !filters.onlineOnly),
                      ),
                    ),
                    _SortChip(
                      label: 'Popular',
                      selected: filters.sort == 'popular',
                      onTap: () => controller.setSort('popular'),
                    ),
                    _SortChip(
                      label: 'New',
                      selected: filters.sort == 'new',
                      onTap: () => controller.setSort('new'),
                    ),
                    _SortChip(
                      label: 'Price',
                      selected: filters.sort == 'price',
                      onTap: () => controller.setSort('price'),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 8),
            GestureDetector(
              onTap: () async {
                final next =
                    await CreatorFilterSheet.show(context, filters);
                if (next != null) controller.applyFilters(next);
              },
              child: Badge(
                isLabelVisible: filters.activeCount > 0,
                label: Text('${filters.activeCount}'),
                backgroundColor: AppColors.rose,
                child: Container(
                  height: 40,
                  width: 40,
                  decoration: BoxDecoration(
                    color: AppColors.surface,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: const Icon(Icons.tune_rounded,
                      size: 20, color: AppColors.textPrimary),
                ),
              ),
            ),
          ],
        );
      }),
    );
  }
}

class _SortChip extends StatelessWidget {
  const _SortChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(right: 8),
        child: GestureDetector(
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: selected ? AppColors.rose : AppColors.surface,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Text(
              label,
              style: TextStyle(
                color: selected ? Colors.white : AppColors.textSecondary,
                fontWeight: FontWeight.w700,
                fontSize: 13,
              ),
            ),
          ),
        ),
      );
}
