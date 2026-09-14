import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/creator_model.dart';
import '../models/paginated.dart';

/// Filters for `GET /api/creators`. Everything is optional; nulls are dropped
/// by [ApiClient] so a default query is just `?limit=20`.
class CreatorFilters {
  const CreatorFilters({
    this.sort = 'popular',
    this.onlineOnly = false,
    this.language,
    this.category,
    this.maxAudioRate,
    this.hasContent = false,
  });

  /// `popular` (default) · `new` · `price` · `online`.
  ///
  /// Note `sort=online` is a *filter*, not an ordering — it means "online
  /// creators, most popular first". Presence lives in the API server's memory
  /// rather than the database, so it cannot be a stable pagination key.
  final String sort;

  final bool onlineOnly;
  final String? language;
  final String? category;
  final int? maxAudioRate;
  final bool hasContent;

  bool get isDefault =>
      sort == 'popular' &&
      !onlineOnly &&
      language == null &&
      category == null &&
      maxAudioRate == null &&
      !hasContent;

  /// How many filters beyond the sort are active — drives the badge count on
  /// the filter button.
  int get activeCount => [
        onlineOnly,
        language != null,
        category != null,
        maxAudioRate != null,
        hasContent,
      ].where((e) => e).length;

  CreatorFilters copyWith({
    String? sort,
    bool? onlineOnly,
    Object? language = _unset,
    Object? category = _unset,
    Object? maxAudioRate = _unset,
    bool? hasContent,
  }) =>
      CreatorFilters(
        sort: sort ?? this.sort,
        onlineOnly: onlineOnly ?? this.onlineOnly,
        language: language == _unset ? this.language : language as String?,
        category: category == _unset ? this.category : category as String?,
        maxAudioRate:
            maxAudioRate == _unset ? this.maxAudioRate : maxAudioRate as int?,
        hasContent: hasContent ?? this.hasContent,
      );

  Map<String, dynamic> toQuery({String? cursor, int? limit}) => {
        'sort': sort,
        if (onlineOnly) 'online': 'true',
        'language': language,
        'category': category,
        'maxAudioRate': maxAudioRate,
        if (hasContent) 'hasContent': 'true',
        'cursor': cursor,
        'limit': limit ?? AppConfig.pageSize,
      };

  static const Object _unset = Object();
}

/// Discovery, creator profiles and blocking.
class CreatorRepository {
  CreatorRepository(this._api);

  final ApiClient _api;

  /// `GET /api/creators` — the home screen. Suspended creators and anyone
  /// either party has blocked are already filtered out server-side.
  Future<Paginated<CreatorSummary>> discover({
    CreatorFilters filters = const CreatorFilters(),
    String? cursor,
    int? limit,
  }) async {
    final json = await _api.get(
      ApiConstants.creators,
      query: filters.toQuery(cursor: cursor, limit: limit),
    );
    return Paginated.fromJson(json, 'creators', CreatorSummary.fromJson);
  }

  /// `GET /api/creators/{id}` — the profile, and the request that tells you
  /// what every button on it should do.
  Future<CreatorProfile> profile(String id) async {
    final json = await _api.get(ApiConstants.creator(id));
    return CreatorProfile.fromJson(json);
  }

  /// `POST /api/blocks` — immediate and symmetric. Neither side can call,
  /// chat, subscribe to, or discover the other afterwards.
  Future<void> block(String userId, {String? reason}) => _api.post(
        ApiConstants.blocks,
        body: {'blockedId': userId, if (reason != null) 'reason': reason},
      );

  Future<void> unblock(String blockId) =>
      _api.delete(ApiConstants.unblock(blockId));

  /// `GET /api/blocks` — deliberately only the blocks *you* created. There is
  /// no way to learn that someone has blocked you, and that is on purpose.
  Future<Paginated<Map<String, dynamic>>> myBlocks({String? cursor}) async {
    final json = await _api.get(
      ApiConstants.blocks,
      query: {'cursor': cursor, 'limit': AppConfig.pageSize},
    );
    return Paginated.fromJson(json, 'blocks', (e) => e);
  }
}
