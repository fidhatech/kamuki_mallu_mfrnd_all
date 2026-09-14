import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../data/models/content_model.dart';
import '../data/models/unlock_outcome.dart';
import '../data/repositories/content_repository.dart';
import 'wallet_controller.dart';

/// The home feed: published posts from creators the user subscribes to.
///
/// A new user has no subscriptions and therefore an empty feed — that is the
/// common case, not an error, and the empty state must route them to
/// discovery rather than showing a blank screen.
///
/// A `paid` post from a creator you subscribe to still appears **locked**
/// here. That is correct, and it is the point of `paid`: a subscription
/// unlocks `subscribers` content, never individually-sold posts.
class FeedController extends GetxController {
  FeedController({
    required ContentRepository content,
    required WalletController wallet,
  })  : _content = content,
        _wallet = wallet;

  final ContentRepository _content;
  final WalletController _wallet;

  final RxList<ContentPost> posts = <ContentPost>[].obs;
  final RxBool loading = false.obs;
  final RxBool loadingMore = false.obs;
  final RxnString error = RxnString();

  String? _cursor;
  bool _exhausted = false;
  int _generation = 0;

  bool get isEmpty => posts.isEmpty && !loading.value && error.value == null;

  // The first fetch belongs in onReady, not onInit: onInit runs synchronously
  // inside the build phase, and the `loading = true` below it would mark a
  // listening Obx dirty mid-build — which Flutter refuses, leaving the screen
  // black. onReady is GetX's post-frame hook and exists for exactly this.
  @override
  void onReady() {
    super.onReady();
    refreshFeed();
  }

  /// Re-reads page one. Worth doing on every focus: a locally cached
  /// `entitled: true` is never trustworthy, because a timed unlock or a
  /// subscription can lapse between screens.
  Future<void> refreshFeed() async {
    final generation = ++_generation;
    loading.value = true;
    error.value = null;
    try {
      final page = await _content.feed();
      if (generation != _generation) return;
      posts.assignAll(page.items);
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
    } on ApiException catch (e) {
      if (generation == _generation) error.value = e.message;
    } finally {
      if (generation == _generation) loading.value = false;
    }
  }

  Future<void> loadMore() async {
    if (_exhausted || loadingMore.value || loading.value) return;
    final generation = _generation;
    loadingMore.value = true;
    try {
      final page = await _content.feed(cursor: _cursor);
      if (generation != _generation) return;
      final seen = posts.map((p) => p.id).toSet();
      posts.addAll(page.items.where((p) => !seen.contains(p.id)));
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
    } on ApiException catch (_) {
      _exhausted = true;
    } finally {
      if (generation == _generation) loadingMore.value = false;
    }
  }

  /// Buys a `paid` post and swaps the unlocked version into the feed. The
  /// endpoint is idempotent, so a double-tap costs nothing extra.
  Future<UnlockOutcome> unlock(String postId) async {
    try {
      final result = await _content.unlock(postId);
      final index = posts.indexWhere((p) => p.id == postId);
      if (index >= 0) posts[index] = result.post;
      await _wallet.load();
      return UnlockOutcome(post: result.post, charged: result.charged);
    } on ApiException catch (e) {
      return UnlockOutcome(error: e.message, statusCode: e.statusCode);
    }
  }
}

