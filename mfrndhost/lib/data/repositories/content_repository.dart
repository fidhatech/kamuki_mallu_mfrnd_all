import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/content_model.dart';
import '../models/paginated.dart';

/// The outcome of an unlock. The `200` vs `201` split exists so the app can
/// tell "you just paid" from "you already owned this" and show a receipt only
/// for the former.
class UnlockResult {
  const UnlockResult({required this.post, required this.charged});

  /// The post **in full** — no second request is needed to render it.
  final ContentPost post;

  /// True for `201` (bought just now), false for `200` (already unlocked,
  /// nothing charged).
  final bool charged;
}

/// Publishing, reading and unlocking posts.
class ContentRepository {
  ContentRepository(this._api);

  final ApiClient _api;

  // ── [user app] reading ────────────────────────────────────────────

  /// `GET /api/content/feed` — posts from creators the user subscribes to.
  /// Empty for a user with no subscriptions, which is the common case for a
  /// new account: send them to discovery rather than showing a blank screen.
  Future<Paginated<ContentPost>> feed({String? cursor, int? limit}) async {
    final json = await _api.get(
      ApiConstants.contentFeed,
      query: {'cursor': cursor, 'limit': limit ?? AppConfig.pageSize},
    );
    return Paginated.fromJson(json, 'content', ContentPost.fromJson);
  }

  /// `GET /api/creators/{id}/content` — one creator's published posts.
  Future<Paginated<ContentPost>> byCreator(
    String creatorId, {
    String? cursor,
    int? limit,
  }) async {
    final json = await _api.get(
      ApiConstants.creatorContent(creatorId),
      query: {'cursor': cursor, 'limit': limit ?? AppConfig.pageSize},
    );
    return Paginated.fromJson(json, 'content', ContentPost.fromJson);
  }

  /// `GET /api/content/{id}` — one post, as you're allowed to see it. This
  /// increments the view count, so call it when a post is actually opened,
  /// not to refresh a list row.
  Future<ContentPost> post(String id) async {
    final json = await _api.get(ApiConstants.contentItem(id));
    return ContentPost.fromJson(json);
  }

  /// `POST /api/content/{id}/unlock` — debits the user, credits the creator,
  /// and returns the post in full.
  ///
  /// **Idempotent**, so a retry after a dropped response is safe: you get
  /// `200` and the post, not a second charge. This is exactly the endpoint
  /// where a user double-taps.
  Future<UnlockResult> unlock(String id) async {
    final res = await _api.postDetailed(ApiConstants.contentUnlock(id));
    return UnlockResult(
      post: ContentPost.fromJson(res.data),
      charged: res.statusCode == 201,
    );
  }

  // ── [creator app] publishing ──────────────────────────────────────

  /// `POST /api/content`. The post is **live immediately** —
  /// `moderationState: "approved"` with `publishedAt` set. Moderation is
  /// reactive: an admin can take it down afterwards.
  Future<ContentPost> publish({
    required List<String> mediaIds,
    String? caption,
    String? previewMediaId,
    PostVisibility visibility = PostVisibility.public,
    int? priceCredits,
    String? unlockMode,
    int? unlockDurationHours,
  }) async {
    final json = await _api.post(ApiConstants.content, body: {
      'mediaIds': mediaIds,
      if (caption != null && caption.isNotEmpty) 'caption': caption,
      if (previewMediaId != null) 'previewMediaId': previewMediaId,
      'visibility': visibilityToApi(visibility),
      if (visibility == PostVisibility.paid) 'priceCredits': priceCredits,
      if (unlockMode != null) 'unlockMode': unlockMode,
      if (unlockMode == 'timed') 'unlockDurationHours': unlockDurationHours,
    });
    return ContentPost.fromJson(json);
  }

  /// `PATCH /api/content/{id}`. A price change **never reprices a sale** —
  /// unlocks snapshot what was paid, so everyone who bought at the old price
  /// keeps their access unchanged.
  ///
  /// Making a post `paid` requires a price in the same request.
  Future<ContentPost> update(
    String id, {
    String? caption,
    PostVisibility? visibility,
    int? priceCredits,
    String? unlockMode,
    int? unlockDurationHours,
  }) async {
    final json = await _api.patch(ApiConstants.contentItem(id), body: {
      if (caption != null) 'caption': caption,
      if (visibility != null) 'visibility': visibilityToApi(visibility),
      if (priceCredits != null) 'priceCredits': priceCredits,
      if (unlockMode != null) 'unlockMode': unlockMode,
      if (unlockDurationHours != null)
        'unlockDurationHours': unlockDurationHours,
    });
    return ContentPost.fromJson(json);
  }

  /// Soft delete. The post stops being served immediately; existing unlock
  /// records stay auditable.
  Future<void> remove(String id) =>
      _api.delete(ApiConstants.contentItem(id));
}
