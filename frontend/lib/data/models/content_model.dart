/// A resolved media object embedded in a content or chat response. The URL is
/// presigned and short-lived — render it, never persist it.
class MediaRef {
  const MediaRef({
    required this.url,
    this.mediaId,
    this.mimeType,
    this.width,
    this.height,
    this.durationSec,
    this.expiresAt,
  });

  final String url;
  final String? mediaId;
  final String? mimeType;
  final int? width;
  final int? height;
  final double? durationSec;

  /// Set on chat attachments (24h out). Cache keys must be evicted on it, or
  /// a user keeps seeing something the product promised to delete.
  final DateTime? expiresAt;

  bool get isVideo => (mimeType ?? '').startsWith('video/');
  bool get isAudio => (mimeType ?? '').startsWith('audio/');

  double get aspectRatio {
    final w = width, h = height;
    if (w == null || h == null || w <= 0 || h <= 0) return 4 / 5;
    return w / h;
  }

  factory MediaRef.fromJson(Map<String, dynamic> json) => MediaRef(
        url: (json['url'] ?? '').toString(),
        mediaId: json['mediaId']?.toString() ?? json['id']?.toString(),
        mimeType: json['mimeType']?.toString(),
        width: (json['width'] as num?)?.toInt(),
        height: (json['height'] as num?)?.toInt(),
        durationSec: (json['durationSec'] as num?)?.toDouble(),
        expiresAt: DateTime.tryParse((json['expiresAt'] ?? '').toString()),
      );
}

/// How a post is gated. The creator picks one per post.
enum PostVisibility {
  /// Anyone.
  public,

  /// Anyone with an active subscription to that creator.
  subscribers,

  /// Anyone who bought an unlock for this specific post. A subscription does
  /// **not** unlock these — that is deliberate, and it is how a creator sells
  /// something extra to people who already subscribe.
  paid,
}

PostVisibility visibilityFrom(String? raw) {
  switch (raw) {
    case 'subscribers':
      return PostVisibility.subscribers;
    case 'paid':
      return PostVisibility.paid;
    default:
      return PostVisibility.public;
  }
}

String visibilityToApi(PostVisibility v) {
  switch (v) {
    case PostVisibility.subscribers:
      return 'subscribers';
    case PostVisibility.paid:
      return 'paid';
    case PostVisibility.public:
      return 'public';
  }
}

/// Why a post is locked, as returned alongside `entitled: false`.
enum LockReason { subscriptionRequired, unlockRequired, unknown }

LockReason lockReasonFrom(String? raw) {
  switch (raw) {
    case 'subscription_required':
      return LockReason.subscriptionRequired;
    case 'unlock_required':
      return LockReason.unlockRequired;
    default:
      return LockReason.unknown;
  }
}

/// One post, exactly as the viewer is allowed to see it.
///
/// **A viewer who is not entitled never receives a media URL** — not a broken
/// one, not an expiring one, not one behind a flag. [media] simply comes back
/// empty and [preview], [mediaCount] and [priceCredits] carry everything the
/// lock overlay needs.
class ContentPost {
  const ContentPost({
    required this.id,
    required this.creatorId,
    required this.visibility,
    required this.entitled,
    this.caption,
    this.priceCredits,
    this.unlockMode,
    this.unlockDurationHours,
    this.mediaCount = 0,
    this.lockReason,
    this.media = const [],
    this.preview,
    this.viewCount = 0,
    this.unlockCount = 0,
    this.earnedCredits = 0,
    this.moderationState,
    this.publishedAt,
    this.createdAt,
    this.unlockExpiresAt,
    this.creatorName,
    this.creatorPhotoUrl,
  });

  final String id;
  final String creatorId;
  final String? caption;
  final PostVisibility visibility;

  /// **The only thing to branch on.** Never infer access from [visibility].
  final bool entitled;

  final int? priceCredits;

  /// `permanent` or `timed`.
  final String? unlockMode;
  final int? unlockDurationHours;

  /// How many items are behind the lock — "3 photos" without leaking them.
  final int mediaCount;

  final LockReason? lockReason;

  /// Empty whenever [entitled] is false.
  final List<MediaRef> media;

  /// The creator's teaser, rendered behind the lock. Null means they supplied
  /// none — fall back to a blurred placeholder, not an empty box.
  final MediaRef? preview;

  final int viewCount;
  final int unlockCount;
  final int earnedCredits;

  /// `approved` / `rejected`. A creator always sees their own work, taken
  /// down or not, so badge it rather than letting it vanish from their editor.
  final String? moderationState;

  final DateTime? publishedAt;
  final DateTime? createdAt;

  /// When a `timed` unlock runs out, if the server tells us.
  final DateTime? unlockExpiresAt;

  // Denormalised creator bits, present on some feed shapes.
  final String? creatorName;
  final String? creatorPhotoUrl;

  bool get isPaid => visibility == PostVisibility.paid;
  bool get isTimed => unlockMode == 'timed';
  bool get isTakenDown => moderationState == 'rejected';

  /// Remaining time on a timed unlock, or null when it does not apply.
  Duration? get unlockRemaining {
    final expiry = unlockExpiresAt;
    if (expiry == null || !entitled) return null;
    final left = expiry.difference(DateTime.now());
    return left.isNegative ? Duration.zero : left;
  }

  /// The price label. "Free" beats "0 credits" everywhere in this product,
  /// and a timed post says what the money buys rather than a bare number.
  String get priceLabel {
    final price = priceCredits ?? 0;
    if (price <= 0) return 'Free';
    if (isTimed && unlockDurationHours != null) {
      return '$price credits · ${unlockDurationHours}h access';
    }
    return '$price credits';
  }

  ContentPost copyWith({
    bool? entitled,
    List<MediaRef>? media,
    LockReason? lockReason,
    int? unlockCount,
    DateTime? unlockExpiresAt,
  }) =>
      ContentPost(
        id: id,
        creatorId: creatorId,
        caption: caption,
        visibility: visibility,
        entitled: entitled ?? this.entitled,
        priceCredits: priceCredits,
        unlockMode: unlockMode,
        unlockDurationHours: unlockDurationHours,
        mediaCount: mediaCount,
        lockReason: lockReason ?? this.lockReason,
        media: media ?? this.media,
        preview: preview,
        viewCount: viewCount,
        unlockCount: unlockCount ?? this.unlockCount,
        earnedCredits: earnedCredits,
        moderationState: moderationState,
        publishedAt: publishedAt,
        createdAt: createdAt,
        unlockExpiresAt: unlockExpiresAt ?? this.unlockExpiresAt,
        creatorName: creatorName,
        creatorPhotoUrl: creatorPhotoUrl,
      );

  factory ContentPost.fromJson(Map<String, dynamic> json) {
    final creator = json['creator'];
    final creatorMap = creator is Map
        ? creator.map((k, v) => MapEntry(k.toString(), v))
        : const <String, dynamic>{};
    return ContentPost(
      id: (json['id'] ?? '').toString(),
      creatorId: (json['creatorId'] ?? creatorMap['id'] ?? '').toString(),
      caption: json['caption']?.toString(),
      visibility: visibilityFrom(json['visibility']?.toString()),
      entitled: json['entitled'] == true,
      priceCredits: (json['priceCredits'] as num?)?.toInt(),
      unlockMode: json['unlockMode']?.toString(),
      unlockDurationHours: (json['unlockDurationHours'] as num?)?.toInt(),
      mediaCount: (json['mediaCount'] as num?)?.toInt() ?? 0,
      lockReason: json['reason'] == null
          ? null
          : lockReasonFrom(json['reason'].toString()),
      media: ((json['media'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) =>
              MediaRef.fromJson(e.map((k, v) => MapEntry(k.toString(), v))))
          .toList(),
      preview: json['preview'] is Map
          ? MediaRef.fromJson((json['preview'] as Map)
              .map((k, v) => MapEntry(k.toString(), v)))
          : null,
      viewCount: _stat(json, 'viewCount'),
      unlockCount: _stat(json, 'unlockCount'),
      earnedCredits: _stat(json, 'earnedCredits'),
      moderationState: json['moderationState']?.toString(),
      publishedAt: DateTime.tryParse((json['publishedAt'] ?? '').toString()),
      createdAt: DateTime.tryParse((json['createdAt'] ?? '').toString()),
      unlockExpiresAt:
          DateTime.tryParse((json['unlockExpiresAt'] ?? '').toString()),
      creatorName: creatorMap['displayName']?.toString() ??
          creatorMap['name']?.toString(),
      creatorPhotoUrl: creatorMap['profilePhotoUrl']?.toString(),
    );
  }

  static int _stat(Map<String, dynamic> json, String key) {
    final stats = json['stats'];
    if (stats is Map && stats[key] is num) return (stats[key] as num).toInt();
    if (json[key] is num) return (json[key] as num).toInt();
    return 0;
  }
}
