import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/creator_model.dart';
import '../models/paginated.dart';

/// Filters for `GET /api/creators`. Everything is optional; nulls are dropped
/// by [ApiClient] so a default query is just `?limit=20`.
///
/// There is no sort and no "online" switch: the server lists only creators who
/// are online *and* have audio, video or chat switched on, most popular first.
class CreatorFilters {
  const CreatorFilters({
    this.language,
    this.category,
    this.maxAudioRate,
    this.hasContent = false,
  });

  /// The languages the home screen's chip row offers, in the order shown.
  /// Lower-case, because that is how the API stores and matches them.
  static const languages = [
    'malayalam',
    'tamil',
    'hindi',
    'telugu',
    'kannada',
    'english',
  ];

  final String? language;
  final String? category;
  final int? maxAudioRate;
  final bool hasContent;

  bool get isDefault =>
      language == null &&
      category == null &&
      maxAudioRate == null &&
      !hasContent;

  /// How many filters the sheet owns are active — drives the badge on the
  /// filter button. Language is left out: the chip row already shows it.
  int get activeCount => [
        category != null,
        maxAudioRate != null,
        hasContent,
      ].where((e) => e).length;

  CreatorFilters copyWith({
    Object? language = _unset,
    Object? category = _unset,
    Object? maxAudioRate = _unset,
    bool? hasContent,
  }) =>
      CreatorFilters(
        language: language == _unset ? this.language : language as String?,
        category: category == _unset ? this.category : category as String?,
        maxAudioRate:
            maxAudioRate == _unset ? this.maxAudioRate : maxAudioRate as int?,
        hasContent: hasContent ?? this.hasContent,
      );

  Map<String, dynamic> toQuery({String? cursor, int? limit}) => {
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
