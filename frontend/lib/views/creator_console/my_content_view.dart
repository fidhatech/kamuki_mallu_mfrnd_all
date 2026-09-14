import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/my_content_controller.dart';
import '../../controllers/provider_console_controller.dart';
import '../../core/media/upload_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/remote_image.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/content_model.dart';
import '../../data/repositories/content_repository.dart';
import 'create_post_view.dart';

/// The creator's own catalogue.
///
/// Unlike every other grid in the app, this one shows the creator's work **in
/// full regardless of state** — including a post an admin has taken down,
/// badged rather than silently missing. A creator who cannot see their own
/// rejected post has no way to understand why their view count stopped.
class MyContentView extends StatefulWidget {
  const MyContentView({super.key});

  @override
  State<MyContentView> createState() => _MyContentViewState();
}

class _MyContentViewState extends State<MyContentView> {
  late final MyContentController _controller = Get.put(
    MyContentController(
      content: Get.find<ContentRepository>(),
      uploads: Get.find<UploadService>(),
      console: Get.find<ProviderConsoleController>(),
    ),
  );

  @override
  void dispose() {
    Get.delete<MyContentController>();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('My posts',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: AppColors.rose,
        foregroundColor: Colors.white,
        onPressed: () => Get.to(() => CreatePostView(controller: _controller)),
        icon: const Icon(Icons.add_rounded),
        label: const Text('New post',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: () => _controller.load(),
        child: Obx(() {
          if (_controller.loading.value && _controller.posts.isEmpty) {
            return const LoadingState(height: 400);
          }
          if (_controller.posts.isEmpty) {
            return ListView(
              padding: const EdgeInsets.all(20),
              children: const [
                EmptyState(
                  icon: Icons.add_photo_alternate_outlined,
                  title: 'No posts yet',
                  message:
                      'Publish photos or videos — free, for subscribers, or '
                      'sold one by one.',
                ),
              ],
            );
          }
          return GridView.builder(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 100),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 2,
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 0.78,
            ),
            itemCount: _controller.posts.length,
            itemBuilder: (_, i) => _OwnPostTile(
              post: _controller.posts[i],
              onDelete: () => _confirmDelete(_controller.posts[i]),
            ),
          );
        }),
      ),
    );
  }

  Future<void> _confirmDelete(ContentPost post) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: const Text('Delete this post?'),
        content: const Text(
          'It stops being served immediately. People who already unlocked it '
          'keep their record of the purchase.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Keep'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child:
                const Text('Delete', style: TextStyle(color: AppColors.error)),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    final error = await _controller.delete(post.id);
    if (!mounted) return;
    if (error != null) AppSnackbar.error(context, error);
  }
}

class _OwnPostTile extends StatelessWidget {
  const _OwnPostTile({required this.post, required this.onDelete});

  final ContentPost post;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final cover = post.media.isNotEmpty ? post.media.first : post.preview;

    return Container(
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
                  child: _Tag(
                    label: switch (post.visibility) {
                      PostVisibility.public => 'Public',
                      PostVisibility.subscribers => 'Subscribers',
                      PostVisibility.paid => post.priceLabel,
                    },
                  ),
                ),
                if (post.isTakenDown)
                  const Positioned(
                    bottom: 8,
                    left: 8,
                    child: _Tag(label: 'Taken down', warning: true),
                  ),
                Positioned(
                  top: 4,
                  right: 4,
                  child: IconButton(
                    onPressed: onDelete,
                    icon: const Icon(Icons.delete_outline_rounded,
                        color: Colors.white, size: 20),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
            child: Row(
              children: [
                const Icon(Icons.remove_red_eye_outlined,
                    size: 13, color: AppColors.textSecondary),
                const SizedBox(width: 4),
                Text('${post.viewCount}', style: AppTextStyles.caption),
                const SizedBox(width: 10),
                const Icon(Icons.lock_open_rounded,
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
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag({required this.label, this.warning = false});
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
