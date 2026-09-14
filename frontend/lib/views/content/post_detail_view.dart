import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/wallet_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/remote_image.dart';
import '../../data/models/content_model.dart';
import '../../data/models/unlock_outcome.dart';
import '../wallet/topup_view.dart';
import 'widgets/unlock_sheet.dart';

/// A single post, full-bleed.
///
/// An entitlement is never trusted from a list row: a timed unlock or a
/// subscription can lapse between screens, so the post is re-read on open and
/// whatever comes back is what renders.
class PostDetailView extends StatefulWidget {
  const PostDetailView({
    super.key,
    required this.post,
    required this.onUnlock,
    this.onSubscribe,
  });

  final ContentPost post;

  /// Runs the purchase. Returns the outcome so this screen can show a receipt
  /// only for a real charge — the endpoint is idempotent and a `200` means
  /// nothing was taken.
  final Future<UnlockOutcome> Function(String postId) onUnlock;

  /// Opens the subscribe sheet for a `subscribers` post.
  final VoidCallback? onSubscribe;

  @override
  State<PostDetailView> createState() => _PostDetailViewState();
}

class _PostDetailViewState extends State<PostDetailView> {
  late ContentPost _post = widget.post;
  final PageController _pager = PageController();
  int _page = 0;
  bool _busy = false;

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  Future<void> _unlock() async {
    setState(() => _busy = true);
    final outcome = await widget.onUnlock(_post.id);
    if (!mounted) return;
    setState(() => _busy = false);

    if (!outcome.ok) {
      if (outcome.needsCredits) {
        Navigator.of(context).pop();
        Get.to(() => const TopupView());
        return;
      }
      AppSnackbar.error(context, outcome.error!);
      return;
    }
    Navigator.of(context).pop(); // close the sheet
    setState(() => _post = outcome.post!);
    if (outcome.charged) {
      AppSnackbar.success(context, 'Unlocked · ${_post.priceCredits} credits');
    }
  }

  @override
  Widget build(BuildContext context) {
    final wallet = Get.find<WalletController>();
    final items = _post.entitled
        ? _post.media
        : <MediaRef>[if (_post.preview != null) _post.preview!];

    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        foregroundColor: Colors.white,
        title: Text(_post.creatorName ?? 'Post'),
      ),
      extendBodyBehindAppBar: true,
      body: Stack(
        children: [
          Positioned.fill(
            child: PageView.builder(
              controller: _pager,
              itemCount: items.isEmpty ? 1 : items.length,
              onPageChanged: (i) => setState(() => _page = i),
              itemBuilder: (_, i) {
                if (items.isEmpty) {
                  return const Center(
                    child: Icon(Icons.image_not_supported_rounded,
                        color: Colors.white24, size: 60),
                  );
                }
                return RemoteImage(
                  url: items[i].url,
                  cacheKey: items[i].mediaId,
                  fit: BoxFit.contain,
                  blurred: !_post.entitled,
                );
              },
            ),
          ),
          if (!_post.entitled)
            Positioned.fill(
              child: Container(color: Colors.black.withOpacity(0.35)),
            ),
          if (items.length > 1)
            Positioned(
              top: MediaQuery.of(context).padding.top + 56,
              left: 0,
              right: 0,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(
                  items.length,
                  (i) => Container(
                    height: 6,
                    width: i == _page ? 18 : 6,
                    margin: const EdgeInsets.symmetric(horizontal: 3),
                    decoration: BoxDecoration(
                      color: i == _page
                          ? Colors.white
                          : Colors.white.withOpacity(0.4),
                      borderRadius: BorderRadius.circular(4),
                    ),
                  ),
                ),
              ),
            ),
          Align(
            alignment: Alignment.bottomCenter,
            child: Container(
              width: double.infinity,
              padding: EdgeInsets.fromLTRB(
                  20, 20, 20, MediaQuery.of(context).padding.bottom + 20),
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [
                    Colors.transparent,
                    Colors.black.withOpacity(0.75),
                  ],
                ),
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (_post.entitled && _post.unlockRemaining != null)
                    _TimedBadge(remaining: _post.unlockRemaining!),
                  if (_post.caption?.isNotEmpty ?? false) ...[
                    const SizedBox(height: 10),
                    Text(
                      _post.caption!,
                      style: const TextStyle(color: Colors.white, fontSize: 15),
                    ),
                  ],
                  if (!_post.entitled) ...[
                    const SizedBox(height: 16),
                    _LockedCta(
                      post: _post,
                      busy: _busy,
                      onUnlock: () => UnlockSheet.show(
                        context,
                        post: _post,
                        balance: wallet.balance.value,
                        onUnlock: _unlock,
                        onTopUp: () {
                          Navigator.of(context).pop();
                          Get.to(() => const TopupView());
                        },
                      ),
                      onSubscribe: widget.onSubscribe,
                    ),
                  ],
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _TimedBadge extends StatelessWidget {
  const _TimedBadge({required this.remaining});
  final Duration remaining;

  @override
  Widget build(BuildContext context) {
    final hours = remaining.inHours;
    final label = hours >= 1
        ? 'Unlocked · ${hours}h left'
        : 'Unlocked · ${remaining.inMinutes}m left';
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: Colors.white.withOpacity(0.2),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.timer_outlined, size: 14, color: Colors.white),
          const SizedBox(width: 6),
          Text(label,
              style: const TextStyle(
                  color: Colors.white,
                  fontSize: 12,
                  fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }
}

class _LockedCta extends StatelessWidget {
  const _LockedCta({
    required this.post,
    required this.busy,
    required this.onUnlock,
    this.onSubscribe,
  });

  final ContentPost post;
  final bool busy;
  final VoidCallback onUnlock;
  final VoidCallback? onSubscribe;

  @override
  Widget build(BuildContext context) {
    final subscription = post.lockReason == LockReason.subscriptionRequired;
    return SizedBox(
      width: double.infinity,
      child: ElevatedButton.icon(
        onPressed: busy
            ? null
            : subscription
                ? onSubscribe
                : onUnlock,
        style: ElevatedButton.styleFrom(
          backgroundColor: AppColors.rose,
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(vertical: 16),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        ),
        icon: Icon(subscription
            ? Icons.workspace_premium_rounded
            : Icons.lock_open_rounded),
        label: Text(
          subscription ? 'Subscribe to view' : 'Unlock · ${post.priceLabel}',
          style: AppTextStyles.button,
        ),
      ),
    );
  }
}
