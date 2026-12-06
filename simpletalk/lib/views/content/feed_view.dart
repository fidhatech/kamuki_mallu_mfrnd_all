import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/feed_controller.dart';
import '../../controllers/home_shell_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/state_views.dart';
import '../creator/creator_profile_view.dart';
import '../home/home_tab.dart';
import '../subscriptions/subscriptions_view.dart';
import 'post_detail_view.dart';
import 'widgets/post_card.dart';

/// The subscriptions feed — posts from creators the user pays for.
///
/// This is the "Instagram subscriptions" half of the product and it is
/// deliberately its own tab, entirely separate from calling. Two behaviours
/// here surprise people and are called out in the UI rather than hidden:
/// an empty feed is normal for a new account (it means no subscriptions yet,
/// not a failure), and a `paid` post from a creator you already subscribe to
/// still shows up locked, because individually-priced posts are sold on top of
/// a subscription rather than included in it.
class FeedView extends StatefulWidget {
  const FeedView({super.key});

  @override
  State<FeedView> createState() => _FeedViewState();
}

class _FeedViewState extends State<FeedView> with WidgetsBindingObserver {
  final FeedController _feed = Get.find<FeedController>();
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scroll.addListener(() {
      if (_scroll.position.pixels >=
          _scroll.position.maxScrollExtent - 400) {
        _feed.loadMore();
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _scroll.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // A cached `entitled: true` is never trustworthy — a timed unlock or a
    // subscription can lapse while the app is in the background.
    if (state == AppLifecycleState.resumed) _feed.refreshFeed();
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: _feed.refreshFeed,
        child: CustomScrollView(
          controller: _scroll,
          // A new account's feed is empty by design — and empty content cannot
          // overscroll under default physics, so the pull would do nothing on
          // the one screen that most needs retrying.
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Exclusive', style: AppTextStyles.heading),
                          const SizedBox(height: 3),
                          Text('Posts from creators you subscribe to',
                              style: AppTextStyles.subheading),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () =>
                          Get.to(() => const SubscriptionsView())
                              ?.then((_) => _feed.refreshFeed()),
                      icon: const Icon(Icons.workspace_premium_rounded),
                      color: AppColors.rose,
                      tooltip: 'My subscriptions',
                    ),
                  ],
                ),
              ),
            ),
            Obx(() {
              if (_feed.loading.value && _feed.posts.isEmpty) {
                return const SliverToBoxAdapter(child: LoadingState());
              }
              if (_feed.error.value != null && _feed.posts.isEmpty) {
                return SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    child: ErrorStateView(
                      message: _feed.error.value!,
                      onRetry: _feed.refreshFeed,
                    ),
                  ),
                );
              }
              if (_feed.isEmpty) {
                return SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    child: EmptyState(
                      icon: Icons.workspace_premium_outlined,
                      title: 'Nothing here yet',
                      message:
                          'Subscribe to a creator and their exclusive photos '
                          'and videos land here.',
                      actionLabel: 'Find creators',
                      onAction: () => Get.find<HomeShellController>()
                          .go(HomeTab.discover),
                    ),
                  ),
                );
              }
              return SliverPadding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                sliver: SliverList(
                  delegate: SliverChildBuilderDelegate(
                    (_, i) {
                      final post = _feed.posts[i];
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 16),
                        child: PostCard(
                          post: post,
                          showCreator: true,
                          onTap: () => Get.to(
                            () => PostDetailView(
                              post: post,
                              onUnlock: _feed.unlock,
                              onSubscribe: () => Get.to(
                                () => CreatorProfileView(
                                    creatorId: post.creatorId),
                              ),
                            ),
                          )?.then((_) => _feed.refreshFeed()),
                        ),
                      );
                    },
                    childCount: _feed.posts.length,
                  ),
                ),
              );
            }),
            SliverToBoxAdapter(
              child: Obx(
                  () => PagingFooter(loading: _feed.loadingMore.value)),
            ),
            const SliverToBoxAdapter(child: SizedBox(height: 110)),
          ],
        ),
      ),
    );
  }
}
