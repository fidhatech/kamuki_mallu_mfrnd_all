import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/my_content_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/remote_image.dart';
import '../../data/models/content_model.dart';
import '../../core/widgets/coin.dart';
import '../home/tabs/social_tab.dart' show PostTag;

/// One of the creator's own posts, seen the way she published it.
///
/// This is deliberately not [PostDetailView]: that screen is built around a
/// viewer's entitlement — a lock overlay, an unlock purchase, a top-up route
/// out — and none of it applies to the person who made the post. What she
/// needs instead is what it earned, who it is gated to, and a way to take it
/// down.
///
/// Pops `true` when the post was deleted, so the grid behind it can say so.
class OwnPostView extends StatefulWidget {
  const OwnPostView({
    super.key,
    required this.post,
    required this.controller,
  });

  final ContentPost post;
  final MyContentController controller;

  @override
  State<OwnPostView> createState() => _OwnPostViewState();
}

class _OwnPostViewState extends State<OwnPostView> {
  final PageController _pager = PageController();
  int _page = 0;
  bool _deleting = false;

  ContentPost get _post => widget.post;

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final items = _post.media;

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Your post',
            style: TextStyle(fontWeight: FontWeight.w800)),
        actions: [
          IconButton(
            onPressed: _deleting ? null : _confirmDelete,
            tooltip: 'Delete',
            icon: const Icon(Icons.delete_outline_rounded,
                color: AppColors.error),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 32),
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(22),
            child: AspectRatio(
              aspectRatio: 4 / 5,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Container(color: AppColors.field),
                  PageView.builder(
                    controller: _pager,
                    itemCount: items.isEmpty ? 1 : items.length,
                    onPageChanged: (i) => setState(() => _page = i),
                    itemBuilder: (_, i) {
                      if (items.isEmpty) {
                        return Center(
                          child: Icon(Icons.image_not_supported_rounded,
                              size: 52, color: AppColors.textSecondary),
                        );
                      }
                      return RemoteImage(
                        url: items[i].url,
                        cacheKey: items[i].mediaId,
                      );
                    },
                  ),
                  if (items.length > 1)
                    Positioned(
                      bottom: 12,
                      left: 0,
                      right: 0,
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: List.generate(
                          items.length,
                          (i) => AnimatedContainer(
                            duration: const Duration(milliseconds: 220),
                            height: 6,
                            width: i == _page ? 18 : 6,
                            margin: const EdgeInsets.symmetric(horizontal: 3),
                            decoration: BoxDecoration(
                              color: i == _page
                                  ? Colors.white
                                  : Colors.white.withOpacity(0.45),
                              borderRadius: BorderRadius.circular(4),
                            ),
                          ),
                        ),
                      ),
                    ),
                  if (_post.isTakenDown)
                    const Positioned(
                      top: 12,
                      left: 12,
                      child: PostTag(label: 'Taken down', warning: true),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 18),
          if (_post.isTakenDown) ...[
            const _TakenDownNotice(),
            const SizedBox(height: 16),
          ],
          Row(
            children: [
              _Metric(
                icon: Icons.remove_red_eye_outlined,
                label: 'Views',
                value: '${_post.viewCount}',
              ),
              const SizedBox(width: 10),
              _Metric(
                icon: Icons.lock_open_rounded,
                label: 'Unlocks',
                value: '${_post.unlockCount}',
              ),
              const SizedBox(width: 10),
              _Metric(
                icon: Icons.savings_rounded,
                label: 'Earned',
                value: '${_post.earnedCredits}',
              ),
            ],
          ),
          const SizedBox(height: 18),
          _DetailRow(
            icon: switch (_post.visibility) {
              PostVisibility.public => Icons.public_rounded,
              PostVisibility.subscribers => Icons.workspace_premium_rounded,
              PostVisibility.paid => Icons.lock_rounded,
            },
            title: switch (_post.visibility) {
              PostVisibility.public => 'Public',
              PostVisibility.subscribers => 'Subscribers only',
              PostVisibility.paid => 'Sold separately',
            },
            subtitle: switch (_post.visibility) {
              PostVisibility.public => 'Anyone can see it',
              PostVisibility.subscribers =>
                'Anyone with an active subscription',
              PostVisibility.paid => _post.priceLabel,
            },
          ),
          if (_post.caption?.isNotEmpty ?? false) ...[
            const SizedBox(height: 14),
            Text('Caption', style: AppTextStyles.label.copyWith(fontSize: 15)),
            const SizedBox(height: 6),
            Text(_post.caption!, style: AppTextStyles.body),
          ],
          const SizedBox(height: 14),
          Text(
            _publishedLabel(),
            style: AppTextStyles.caption,
          ),
        ],
      ),
    );
  }

  String _publishedLabel() {
    final at = _post.publishedAt ?? _post.createdAt;
    if (at == null) return '${_post.mediaCount} item(s)';
    final local = at.toLocal();
    final d = '${local.day.toString().padLeft(2, '0')}/'
        '${local.month.toString().padLeft(2, '0')}/${local.year}';
    return 'Published $d · ${_post.mediaCount} item(s)';
  }

  Future<void> _confirmDelete() async {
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

    setState(() => _deleting = true);
    final error = await widget.controller.delete(_post.id);
    if (!mounted) return;
    setState(() => _deleting = false);
    if (error != null) {
      AppSnackbar.error(context, error);
      return;
    }
    // The grid owns the "deleted" message: this screen is already on its way
    // out, and a snackbar posted on a route being popped is a flicker.
    Get.back(result: true);
  }
}

/// Why a taken-down post is still on this screen at all. Moderation here is
/// reactive — an admin hid it after the fact — and only an admin can restore
/// it, which is the part a creator otherwise has no way to learn.
class _TakenDownNotice extends StatelessWidget {
  const _TakenDownNotice();

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.error.withOpacity(0.08),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Icon(Icons.visibility_off_rounded,
                size: 18, color: AppColors.error),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'An admin took this post down. Nobody else can see it, and '
                'only an admin can put it back — reposting it will not.',
                style: AppTextStyles.caption,
              ),
            ),
          ],
        ),
      );
}

class _Metric extends StatelessWidget {
  const _Metric({
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Expanded(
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

class _DetailRow extends StatelessWidget {
  const _DetailRow({
    required this.icon,
    required this.title,
    required this.subtitle,
  });

  final IconData icon;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            Icon(icon, size: 20, color: AppColors.rose),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title,
                      style: AppTextStyles.body
                          .copyWith(fontWeight: FontWeight.w700)),
                  Text(subtitle, style: AppTextStyles.caption),
                ],
              ),
            ),
          ],
        ),
      );
}
