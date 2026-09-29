import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../data/models/content_model.dart';
import '../data/models/unlock_outcome.dart';
import '../data/models/creator_model.dart';
import '../data/repositories/content_repository.dart';
import '../data/repositories/creator_repository.dart';
import '../data/repositories/subscription_repository.dart';
import 'wallet_controller.dart';

/// One creator's profile screen.
///
/// `GET /api/creators/{id}` answers four questions in one request — can this
/// user call, video-call, chat and see content right now, and if not, why —
/// and every control on the screen renders straight from its verdict. The app
/// never re-derives access by comparing a balance to a rate: that drifts from
/// the server the first time a rule changes, and it gets the *ordering*
/// wrong, which is what stops us selling credits to someone who is blocked.
class CreatorProfileController extends GetxController {
  CreatorProfileController({
    required CreatorRepository creators,
    required ContentRepository content,
    required SubscriptionRepository subscriptions,
    required WalletController wallet,
  })  : _creators = creators,
        _content = content,
        _subscriptions = subscriptions,
        _wallet = wallet;

  final CreatorRepository _creators;
  final ContentRepository _content;
  final SubscriptionRepository _subscriptions;
  final WalletController _wallet;

  final Rxn<CreatorProfile> profile = Rxn<CreatorProfile>();
  final RxList<ContentPost> posts = <ContentPost>[].obs;

  final RxBool loading = false.obs;
  final RxBool loadingPosts = false.obs;
  final RxBool subscribing = false.obs;
  final RxnString error = RxnString();

  /// Set when the profile answers `403`/blocked. The screen's only correct
  /// response is to navigate back without explaining why.
  final RxBool gone = false.obs;

  String? _postCursor;
  bool _postsExhausted = false;
  bool _resetPending = false;
  String _creatorId = '';

  String get creatorId => _creatorId;

  /// Whether another cursor page of posts exists. The profile's tabs filter
  /// what has been loaded, so a tab can legitimately look empty while the
  /// posts that belong in it are still a page away — it uses this to keep
  /// paging instead of claiming there is nothing there.
  bool get hasMorePosts => !_postsExhausted;

  Future<void> open(String creatorId) async {
    _creatorId = creatorId;
    await load();
  }

  /// Re-reads the profile AND its posts. Called on open, whenever the screen
  /// regains focus, and after subscribing or cancelling — a timed unlock or a
  /// subscription can lapse between screens, a new one unlocks posts already
  /// on screen, and a locally cached `entitled: true` must never be trusted.
  /// Each post carries its own entitlement, so refreshing only the profile
  /// left subscriber posts showing locked until the screen was reopened.
  Future<void> load() async {
    loading.value = true;
    error.value = null;
    try {
      final fresh = await _creators.profile(_creatorId);
      profile.value = fresh;
      if (posts.isEmpty) posts.assignAll(fresh.content);
      gone.value = fresh.isBlocked;
      if (!fresh.isBlocked) await loadPosts(reset: true);
    } on ApiException catch (e) {
      // 403 blocked · 404 no such creator, or suspended. The app should not
      // distinguish "gone" from "suspended" — both are "isn't available".
      if (e.statusCode == 403 || e.statusCode == 404) {
        gone.value = true;
      } else {
        error.value = e.message;
      }
    } finally {
      loading.value = false;
    }
  }

  Future<void> loadPosts({bool reset = false}) async {
    if (reset) {
      _postCursor = null;
      _postsExhausted = false;
    }
    if (loadingPosts.value) {
      // A reset asked for mid-page (subscribing while scrolling) must still
      // happen, or the grid keeps the pre-subscription entitlements.
      if (reset) _resetPending = true;
      return;
    }
    if (_postsExhausted) return;
    loadingPosts.value = true;
    try {
      final page = await _content.byCreator(_creatorId, cursor: _postCursor);
      if (reset) {
        posts.assignAll(page.items);
      } else {
        final seen = posts.map((p) => p.id).toSet();
        posts.addAll(page.items.where((p) => !seen.contains(p.id)));
      }
      _postCursor = page.nextCursor;
      _postsExhausted = !page.hasMore;
    } on ApiException catch (_) {
      // A content failure must not blank the profile — the call and chat
      // buttons are still valid. Leave the grid as it is.
      _postsExhausted = true;
    } finally {
      loadingPosts.value = false;
    }
    if (_resetPending) {
      _resetPending = false;
      await loadPosts(reset: true);
    }
  }

  // ── Subscribing ───────────────────────────────────────────────────

  /// Returns null on success, or a message to show.
  ///
  /// `409` is a state-sync problem rather than an error: refetch and show the
  /// subscription they already have.
  Future<String?> subscribe() async {
    if (subscribing.value) return null;
    subscribing.value = true;
    try {
      await _subscriptions.subscribe(_creatorId);
      await load();
      await _wallet.load();
      return null;
    } on ApiException catch (e) {
      if (e.statusCode == 409) {
        await load();
        return null;
      }
      return e.message;
    } finally {
      subscribing.value = false;
    }
  }

  Future<String?> cancelSubscription() async {
    final sub = profile.value?.subscription;
    if (sub == null) return null;
    try {
      await _subscriptions.cancel(sub.id);
      await load();
      return null;
    } on ApiException catch (e) {
      // 409 means it had already ended — the screen was simply stale.
      if (e.statusCode == 409) {
        await load();
        return null;
      }
      return e.message;
    }
  }

  Future<String?> renewSubscription() async {
    final sub = profile.value?.subscription;
    if (sub == null) return null;
    try {
      await _subscriptions.renew(sub.id);
      await load();
      await _wallet.load();
      return null;
    } on ApiException catch (e) {
      return e.message;
    }
  }

  // ── Unlocking a paid post ─────────────────────────────────────────

  /// Buys a `paid` post. Idempotent server-side, so a double-tap or a retry
  /// after a dropped response costs nothing extra — `charged` is false when
  /// the post was already owned, and only a real purchase deserves a receipt.
  Future<UnlockOutcome> unlock(String postId) async {
    try {
      final result = await _content.unlock(postId);
      _replacePost(result.post);
      await _wallet.load();
      return UnlockOutcome(post: result.post, charged: result.charged);
    } on ApiException catch (e) {
      return UnlockOutcome(error: e.message, statusCode: e.statusCode);
    }
  }

  void _replacePost(ContentPost post) {
    final index = posts.indexWhere((p) => p.id == post.id);
    if (index >= 0) posts[index] = post;
  }

  /// Blocks this creator. Immediate and symmetric — neither side can call,
  /// chat, subscribe to or discover the other afterwards.
  Future<String?> block() async {
    try {
      await _creators.block(_creatorId);
      gone.value = true;
      return null;
    } on ApiException catch (e) {
      return e.message;
    }
  }
}

