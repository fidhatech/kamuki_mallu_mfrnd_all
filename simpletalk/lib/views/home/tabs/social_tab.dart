import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../controllers/my_content_controller.dart';
import '../../../controllers/provider_console_controller.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/app_snackbar.dart';
import '../../../core/widgets/remote_image.dart';
import '../../../core/widgets/state_views.dart';
import '../../../data/models/content_model.dart';
import '../../../data/models/creator_model.dart';
import '../../creator_console/create_post_view.dart';
import '../../../core/widgets/coin.dart';
import '../../creator_console/own_post_view.dart';

/// The creator's social tab: everything she has published, and the way to
/// publish more.
///
/// It is its own destination rather than a screen buried in the Studio because
/// posting is a daily job, not a setting — the Studio is where rates and
/// switches live, and a creator should not have to walk through it to put up a
/// photo.
///
/// Unlike every other grid in the app, this one shows the creator's work **in
/// full regardless of state** — including a post an admin has taken down,
/// badged rather than silently missing. A creator who cannot see their own
/// taken-down post has no way to understand why its views stopped.
class SocialTab extends StatefulWidget {
  const SocialTab({super.key});

  @override
  State<SocialTab> createState() => _SocialTabState();
}

class _SocialTabState extends State<SocialTab> {
  final MyContentController _content = Get.find<MyContentController>();
  final ProviderConsoleController _console =
      Get.find<ProviderConsoleController>();
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 400) {
        _content.loadMore();
      }
    });
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  /// The composer is a pushed route, not a tab body: it owns the drafts it
  /// stages and clears them on the way out, which only works if leaving it is
  /// a real pop rather than a tab switch the creator might wander back from.
  void _compose() => Get.to(() => CreatePostView(controller: _content));

  Future<void> _open(ContentPost post) async {
    final deleted = await Get.to<bool>(
      () => OwnPostView(post: post, controller: _content),
    );
    if (deleted == true && mounted) {
      AppSnackbar.success(context, 'Post deleted');
    }
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: () async {
          await _content.load();
          await _console.load();
        },
        child: CustomScrollView(
          controller: _scroll,
          // Always scrollable so pull-to-refresh still works on the empty and
          // error states, which are shorter than the viewport.
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverToBoxAdapter(child: _Header(onCompose: _compose)),
            // The observable is read *inside* the Obx, not behind a widget
            // boundary: an Obx whose builder touches nothing observable throws
            // rather than silently never updating.
            SliverToBoxAdapter(
              child: Obx(
                () => _StatsStrip(stats: _console.profile.value?.stats),
              ),
            ),
            Obx(() {
              if (_content.loading.value && _content.posts.isEmpty) {
                return const SliverToBoxAdapter(child: LoadingState());
              }
              if (_content.error.value != null && _content.posts.isEmpty) {
                return SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    child: ErrorStateView(
                      message: _content.error.value!,
                      onRetry: () => _content.load(),
                    ),
                  ),
                );
              }
              if (_content.posts.isEmpty) {
                return SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 8, 20, 120),
                    child: EmptyState(
                      icon: Icons.add_photo_alternate_outlined,
                      title: 'Nothing posted yet',
                      message:
                          'Publish photos or videos — free, for subscribers, '
                          'or sold one by one.',
                      actionLabel: 'Create your first post',
                      onAction: _compose,
                    ),
                  ),
                );
              }
              return SliverPadding(
                padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
                sliver: SliverGrid(
                  gridDelegate:
                      const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 2,
                    mainAxisSpacing: 12,
                    crossAxisSpacing: 12,
                    childAspectRatio: 0.74,
                  ),
                  delegate: SliverChildBuilderDelegate(
                    (_, i) {
                      final post = _content.posts[i];
                      return _OwnPostTile(
                        post: post,
                        onTap: () => _open(post),
                      );
                    },
                    childCount: _content.posts.length,
                  ),
                ),
              );
            }),
            // The floating bottom bar overlaps the body, so the last row needs
            // clearance of its own or it sits under the nav pill.
            SliverToBoxAdapter(
              child: Obx(
                () => Padding(
                  padding: const EdgeInsets.only(bottom: 100),
                  child: PagingFooter(
                    loading:
                        _content.loading.value && _content.posts.isNotEmpty,
                    hasMore: _content.hasMore,
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.onCompose});

  final VoidCallback onCompose;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 14),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Social', style: AppTextStyles.heading),
                const SizedBox(height: 3),
                Text('Everything you have published',
                    style: AppTextStyles.subheading),
              ],
            ),
          ),
          // A tab body has no Scaffold of its own, so there is no FloatingActionButton
          // slot to put this in — and a FAB would land on top of the nav pill anyway.
          GestureDetector(
            onTap: onCompose,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
              decoration: BoxDecoration(
                gradient: AppColors.brandGradient,
                borderRadius: BorderRadius.circular(18),
              ),
              child: const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.add_rounded, size: 18, color: Colors.white),
                  SizedBox(width: 6),
                  Text(
                    'New post',
                    style: TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w800,
                      fontSize: 13.5,
                    ),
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

/// Posts, subscribers and lifetime earnings — all three read off the console's
/// own profile rather than summed from the page on screen, so they stay right
/// while the grid is still only one cursor page deep.
class _StatsStrip extends StatelessWidget {
  const _StatsStrip({required this.stats});

  final CreatorStats? stats;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 18),
      child: Row(
        children: [
          _Stat(
            icon: Icons.photo_library_rounded,
            label: 'Posts',
            value: '${stats?.contentCount ?? 0}',
          ),
          const SizedBox(width: 10),
          _Stat(
            icon: Icons.workspace_premium_rounded,
            label: 'Subscribers',
            value: '${stats?.subscriberCount ?? 0}',
          ),
          const SizedBox(width: 10),
          _Stat(
            icon: Icons.savings_rounded,
            label: 'Earned',
            value: '${stats?.totalEarnedCredits ?? 0}',
          ),
        ],
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 12),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Coins are gold, everywhere.
            icon == Icons.savings_rounded ? const Coin(size: 17) : Icon(icon, size: 17, color: AppColors.rose),
            const SizedBox(height: 8),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(
                value,
                style: AppTextStyles.body
                    .copyWith(fontWeight: FontWeight.w800, fontSize: 19),
              ),
            ),
            Text(label, style: AppTextStyles.caption),
          ],
        ),
      ),
    );
  }
}

/// One of the creator's own posts. The whole tile opens it — deleting lives
/// behind that, not under a thumb-sized icon on a grid where the neighbouring
/// tap target is another post entirely.
class _OwnPostTile extends StatelessWidget {
  const _OwnPostTile({required this.post, required this.onTap});

  final ContentPost post;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cover = post.media.isNotEmpty ? post.media.first : post.preview;

    return GestureDetector(
      onTap: onTap,
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Stack(
                fit: StackFit.expand,
                children: [
                  RemoteImage(url: cover?.url, cacheKey: cover?.mediaId),
                  Positioned(
                    top: 8,
                    left: 8,
                    child: PostTag(
                      label: switch (post.visibility) {
                        PostVisibility.public => 'Public',
                        PostVisibility.subscribers => 'Subscribers',
                        PostVisibility.paid => post.priceLabel,
                      },
                    ),
                  ),
                  if (post.mediaCount > 1)
                    Positioned(
                      top: 8,
                      right: 8,
                      child: PostTag(label: '${post.mediaCount}'),
                    ),
                  if (post.isTakenDown)
                    const Positioned(
                      bottom: 8,
                      left: 8,
                      child: PostTag(label: 'Taken down', warning: true),
                    ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
              child: Row(
                children: [
                  Icon(Icons.remove_red_eye_outlined,
                      size: 13, color: AppColors.textSecondary),
                  const SizedBox(width: 4),
                  Text('${post.viewCount}', style: AppTextStyles.caption),
                  const SizedBox(width: 10),
                  Icon(Icons.lock_open_rounded,
                      size: 13, color: AppColors.textSecondary),
                  const SizedBox(width: 4),
                  Text('${post.unlockCount}', style: AppTextStyles.caption),
                  const Spacer(),
                  Text('${post.earnedCredits}',
                      style: AppTextStyles.caption
                          .copyWith(fontWeight: FontWeight.w800)),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The small pill that labels a post's gating or its state. Shared with
/// [OwnPostView], which badges the same post on its own screen.
class PostTag extends StatelessWidget {
  const PostTag({super.key, required this.label, this.warning = false});

  final String label;
  final bool warning;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: warning
              ? AppColors.error.withOpacity(0.9)
              : Colors.black.withOpacity(0.45),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Text(label,
            style: const TextStyle(
                color: Colors.white,
                fontSize: 10.5,
                fontWeight: FontWeight.w700)),
      );
}
