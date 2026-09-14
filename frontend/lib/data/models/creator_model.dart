import 'content_model.dart';
import 'subscription_model.dart';

/// Why a paid interaction is refused. The server evaluates these **in this
/// order** and the first failure wins, which is why the UI must switch on the
/// reason rather than re-derive it: a blocked user with an empty wallet is
/// told `blocked`, never `insufficientBalance`, and must not be sold credits
/// they cannot use.
enum AccessReason {
  /// Suspended by an admin, or this feature is switched off right now.
  /// Nothing the user can do fixes it — disable the control, offer no remedy.
  creatorUnavailable,

  /// Either party blocked the other. Never say which way round.
  blocked,

  /// The creator gated this feature behind a weekly subscription.
  subscriptionRequired,

  /// The wallet cannot cover one minute at `rate`.
  insufficientBalance,

  /// A reason the client does not know about yet. Treated like
  /// [creatorUnavailable] — refuse, do not offer a fix we cannot verify.
  unknown,
}

AccessReason accessReasonFrom(String? raw) {
  switch (raw) {
    case 'creator_unavailable':
      return AccessReason.creatorUnavailable;
    case 'blocked':
      return AccessReason.blocked;
    case 'subscription_required':
      return AccessReason.subscriptionRequired;
    case 'insufficient_balance':
      return AccessReason.insufficientBalance;
    default:
      return AccessReason.unknown;
  }
}

/// The server's answer to "can this user do this with this creator right
/// now, and if not, why not". The app never computes this itself — comparing
/// a balance against a rate client-side drifts from the server the first time
/// a rule changes.
class AccessVerdict {
  const AccessVerdict({
    required this.allowed,
    this.reason,
    this.requires,
    this.rate,
    this.subscription,
  });

  final bool allowed;
  final AccessReason? reason;

  /// `"subscription"`, `"credits"`, or null — what would fix it.
  final String? requires;

  /// Credits per minute for this feature, or null where the concept does not
  /// apply (content has no per-minute rate).
  final int? rate;

  final SubscriptionModel? subscription;

  /// A verdict for a feature the profile response did not describe. Refuses
  /// rather than guessing — an absent verdict is not permission.
  static const AccessVerdict unknownFeature = AccessVerdict(
    allowed: false,
    reason: AccessReason.unknown,
  );

  factory AccessVerdict.fromJson(Map<String, dynamic> json) => AccessVerdict(
        allowed: json['allowed'] == true,
        reason: json['reason'] == null
            ? null
            : accessReasonFrom(json['reason'].toString()),
        requires: json['requires']?.toString(),
        rate: (json['rate'] as num?)?.toInt(),
        subscription: json['subscription'] is Map
            ? SubscriptionModel.fromJson(
                (json['subscription'] as Map)
                    .map((k, v) => MapEntry(k.toString(), v)),
              )
            : null,
      );
}

/// One time-of-day override slot on a creator's schedule (`PATCH
/// /api/provider/me/pricing-schedule`). Same window every day, in UTC minute-
/// of-day — `startMinute` 0-1439, `endMinute` 1-1440 (exclusive at the top,
/// so 1440 reaches through the last minute of the day). A slot only needs to
/// carry the streams it overrides: anything it doesn't set falls back to the
/// creator's flat `CreatorPricing`, which is why the three rates here are
/// nullable rather than defaulting to zero — zero is a real, free price and
/// must not be confused with "not overridden".
class PricingTimeSlot {
  const PricingTimeSlot({
    required this.startMinute,
    required this.endMinute,
    this.audioPerMinute,
    this.videoPerMinute,
    this.chatPerMinute,
  });

  final int startMinute;
  final int endMinute;
  final int? audioPerMinute;
  final int? videoPerMinute;
  final int? chatPerMinute;

  bool overlaps(PricingTimeSlot other) =>
      startMinute < other.endMinute && other.startMinute < endMinute;

  PricingTimeSlot copyWith({
    int? startMinute,
    int? endMinute,
    int? audioPerMinute,
    bool clearAudio = false,
    int? videoPerMinute,
    bool clearVideo = false,
    int? chatPerMinute,
    bool clearChat = false,
  }) =>
      PricingTimeSlot(
        startMinute: startMinute ?? this.startMinute,
        endMinute: endMinute ?? this.endMinute,
        audioPerMinute:
            clearAudio ? null : (audioPerMinute ?? this.audioPerMinute),
        videoPerMinute:
            clearVideo ? null : (videoPerMinute ?? this.videoPerMinute),
        chatPerMinute: clearChat ? null : (chatPerMinute ?? this.chatPerMinute),
      );

  static String formatMinute(int minute) {
    final clamped = minute.clamp(0, 1440);
    final hour = (clamped ~/ 60) % 24;
    final minutePart = clamped % 60;
    // 1440 is midnight at the end of the day, not the start — display it as
    // 24:00 rather than wrapping to 00:00, which would read as a zero-length
    // slot instead of one that runs to the end of the day.
    final displayHour = clamped == 1440 ? 24 : hour;
    return '${displayHour.toString().padLeft(2, '0')}:${minutePart.toString().padLeft(2, '0')}';
  }

  String get rangeLabel =>
      '${formatMinute(startMinute)}–${formatMinute(endMinute)} UTC';

  factory PricingTimeSlot.fromJson(Map<String, dynamic> json) =>
      PricingTimeSlot(
        startMinute: (json['startMinute'] as num?)?.toInt() ?? 0,
        endMinute: (json['endMinute'] as num?)?.toInt() ?? 0,
        audioPerMinute: (json['audioPerMinute'] as num?)?.toInt(),
        videoPerMinute: (json['videoPerMinute'] as num?)?.toInt(),
        chatPerMinute: (json['chatPerMinute'] as num?)?.toInt(),
      );

  Map<String, dynamic> toJson() => {
        'startMinute': startMinute,
        'endMinute': endMinute,
        if (audioPerMinute != null) 'audioPerMinute': audioPerMinute,
        if (videoPerMinute != null) 'videoPerMinute': videoPerMinute,
        if (chatPerMinute != null) 'chatPerMinute': chatPerMinute,
      };
}

/// The creator's four prices, in whole credits. `0` means free, not unset.
class CreatorPricing {
  const CreatorPricing({
    this.audioPerMinute = 0,
    this.videoPerMinute = 0,
    this.chatPerMinute = 0,
    this.subscriptionWeekly = 0,
    this.timeSlots = const [],
  });

  final int audioPerMinute;
  final int videoPerMinute;
  final int chatPerMinute;
  final int subscriptionWeekly;

  /// Time-of-day overrides, normalized (sorted, non-overlapping) by the
  /// server. Never sliced for `subscriptionWeekly` — that price is not
  /// time-sensitive.
  final List<PricingTimeSlot> timeSlots;

  int rateFor(String feature) {
    switch (feature) {
      case 'video':
        return videoPerMinute;
      case 'chat':
        return chatPerMinute;
      case 'audio':
      default:
        return audioPerMinute;
    }
  }

  factory CreatorPricing.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const CreatorPricing();
    return CreatorPricing(
      audioPerMinute: (json['audioPerMinute'] as num?)?.toInt() ?? 0,
      videoPerMinute: (json['videoPerMinute'] as num?)?.toInt() ?? 0,
      chatPerMinute: (json['chatPerMinute'] as num?)?.toInt() ?? 0,
      subscriptionWeekly: (json['subscriptionWeekly'] as num?)?.toInt() ?? 0,
      timeSlots: ((json['timeSlots'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => PricingTimeSlot.fromJson(
              e.map((k, v) => MapEntry(k.toString(), v))))
          .toList(),
    );
  }

  Map<String, dynamic> toJson() => {
        'audioPerMinute': audioPerMinute,
        'videoPerMinute': videoPerMinute,
        'chatPerMinute': chatPerMinute,
        'subscriptionWeekly': subscriptionWeekly,
      };
}

/// The creator's own switches. Deliberately separate from socket presence: a
/// creator can be connected but not accepting calls, which produces
/// `creator_unavailable`, not "offline".
///
/// Audio and video are two switches, not one. The backend today stores a
/// single `acceptingCalls`, so [acceptingAudioCalls] and [acceptingVideoCalls]
/// fall back to it when the per-type fields are absent — an older server
/// therefore behaves exactly as it does now rather than reading as "both off".
/// [hasPerTypeFlags] is how the creator console finds out whether the server
/// actually stored the split, without the app having to guess.
class CreatorAvailability {
  const CreatorAvailability({
    this.acceptingCalls = false,
    this.acceptingChats = false,
    bool? acceptingAudioCalls,
    bool? acceptingVideoCalls,
  })  : _audio = acceptingAudioCalls,
        _video = acceptingVideoCalls;

  /// The combined switch the backend owns. True when *either* call type is on.
  final bool acceptingCalls;
  final bool acceptingChats;

  final bool? _audio;
  final bool? _video;

  bool get acceptingAudioCalls => _audio ?? acceptingCalls;
  bool get acceptingVideoCalls => _video ?? acceptingCalls;

  /// Whether the payload carried the per-type switches at all.
  bool get hasPerTypeFlags => _audio != null || _video != null;

  /// `audio` · `video` — anything else is treated as audio, which is the
  /// server's own default for an unknown call type.
  bool acceptsCallType(String callType) =>
      callType == 'video' ? acceptingVideoCalls : acceptingAudioCalls;

  CreatorAvailability copyWith({
    bool? acceptingChats,
    bool? acceptingAudioCalls,
    bool? acceptingVideoCalls,
  }) {
    final audio = acceptingAudioCalls ?? this.acceptingAudioCalls;
    final video = acceptingVideoCalls ?? this.acceptingVideoCalls;
    return CreatorAvailability(
      // The combined flag is derived, never set by hand: a creator with video
      // on and audio off is still "accepting calls" as far as the backend is
      // concerned.
      acceptingCalls: audio || video,
      acceptingChats: acceptingChats ?? this.acceptingChats,
      acceptingAudioCalls: audio,
      acceptingVideoCalls: video,
    );
  }

  factory CreatorAvailability.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const CreatorAvailability();
    bool? flag(String key) {
      final value = json[key];
      return value == null ? null : value == true;
    }

    return CreatorAvailability(
      acceptingCalls: json['acceptingCalls'] == true,
      acceptingChats: json['acceptingChats'] == true,
      acceptingAudioCalls: flag('acceptingAudioCalls'),
      acceptingVideoCalls: flag('acceptingVideoCalls'),
    );
  }
}

class CreatorStats {
  const CreatorStats({
    this.subscriberCount = 0,
    this.contentCount = 0,
    this.totalEarnedCredits = 0,
  });

  final int subscriberCount;
  final int contentCount;
  final int totalEarnedCredits;

  factory CreatorStats.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const CreatorStats();
    return CreatorStats(
      subscriberCount: (json['subscriberCount'] as num?)?.toInt() ?? 0,
      contentCount: (json['contentCount'] as num?)?.toInt() ?? 0,
      totalEarnedCredits: (json['totalEarnedCredits'] as num?)?.toInt() ?? 0,
    );
  }
}

/// A row in discovery (`GET /api/creators`).
class CreatorSummary {
  const CreatorSummary({
    required this.id,
    required this.name,
    required this.displayName,
    required this.online,
    this.bio,
    this.gender,
    this.age,
    this.languages = const [],
    this.categories = const [],
    this.profilePhotoUrl,
    this.pricing = const CreatorPricing(),
    this.accessRules = const {},
    this.availability = const CreatorAvailability(),
    this.stats = const CreatorStats(),
  });

  final String id;
  final String name;
  final String displayName;
  final String? bio;
  final String? gender;
  final int? age;
  final List<String> languages;
  final List<String> categories;

  /// Live socket presence at the moment the request was handled. Not pushed —
  /// re-fetch the first page when the screen regains focus.
  final bool online;

  /// Presigned for ~15 minutes. Never persist it; cache by id if you must.
  final String? profilePhotoUrl;

  final CreatorPricing pricing;

  /// The creator's *rule* per feature — `open` or `subscribers_only`. This is
  /// not a verdict for you: it says video needs a subscription, not whether
  /// you have one. Good for a lock badge, useless as permission.
  final Map<String, String> accessRules;

  final CreatorAvailability availability;
  final CreatorStats stats;

  bool requiresSubscriptionFor(String feature) =>
      accessRules[feature] == 'subscribers_only';

  String get label => displayName.trim().isNotEmpty ? displayName : name;

  String get initials {
    final parts =
        label.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }

  factory CreatorSummary.fromJson(Map<String, dynamic> json) => CreatorSummary(
        id: (json['id'] ?? '').toString(),
        name: (json['name'] ?? '').toString(),
        displayName: (json['displayName'] ?? json['name'] ?? '').toString(),
        bio: json['bio']?.toString(),
        gender: json['gender']?.toString(),
        age: (json['age'] as num?)?.toInt(),
        languages: _stringList(json['languages']),
        categories: _stringList(json['categories']),
        online: json['online'] == true,
        profilePhotoUrl: _nonEmpty(json['profilePhotoUrl']),
        pricing: CreatorPricing.fromJson(_map(json['pricing'])),
        accessRules: _stringMap(json['access']),
        availability: CreatorAvailability.fromJson(_map(json['availability'])),
        stats: CreatorStats.fromJson(_map(json['stats'])),
      );
}

/// The profile screen (`GET /api/creators/{id}`): one request, four verdicts,
/// and the first page of content.
class CreatorProfile {
  const CreatorProfile({
    required this.id,
    required this.displayName,
    required this.online,
    this.bio,
    this.age,
    this.profilePhotoUrl,
    this.coverPhotoUrl,
    this.pricing = const CreatorPricing(),
    this.availability = const CreatorAvailability(),
    this.stats = const CreatorStats(),
    this.subscription,
    this.access = const {},
    this.content = const [],
  });

  final String id;
  final String displayName;
  final String? bio;
  final int? age;
  final bool online;
  final String? profilePhotoUrl;
  final String? coverPhotoUrl;
  final CreatorPricing pricing;
  final CreatorAvailability availability;
  final CreatorStats stats;

  /// The viewer's subscription to this creator, if any.
  final SubscriptionModel? subscription;

  /// Verdicts keyed `audio` · `video` · `chat` · `content`.
  final Map<String, AccessVerdict> access;

  /// Up to 6 recent posts, each carrying its own entitlement.
  final List<ContentPost> content;

  AccessVerdict verdict(String feature) =>
      access[feature] ?? AccessVerdict.unknownFeature;

  /// True when *any* feature is refused because the viewer is blocked. The
  /// only correct response is to navigate away without explaining.
  bool get isBlocked =>
      access.values.any((v) => v.reason == AccessReason.blocked);

  String get initials {
    final parts = displayName
        .trim()
        .split(RegExp(r'\s+'))
        .where((p) => p.isNotEmpty)
        .toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }

  factory CreatorProfile.fromJson(Map<String, dynamic> json) {
    final rawAccess = _map(json['access']) ?? const {};
    return CreatorProfile(
      id: (json['id'] ?? '').toString(),
      displayName: (json['displayName'] ?? json['name'] ?? '').toString(),
      bio: json['bio']?.toString(),
      age: (json['age'] as num?)?.toInt(),
      online: json['online'] == true,
      profilePhotoUrl: _nonEmpty(json['profilePhotoUrl']),
      coverPhotoUrl: _nonEmpty(json['coverPhotoUrl']),
      pricing: CreatorPricing.fromJson(_map(json['pricing'])),
      availability: CreatorAvailability.fromJson(_map(json['availability'])),
      stats: CreatorStats.fromJson(_map(json['stats'])),
      subscription: json['subscription'] is Map
          ? SubscriptionModel.fromJson(_map(json['subscription'])!)
          : null,
      access: rawAccess.map(
        (key, value) => MapEntry(
          key,
          value is Map
              ? AccessVerdict.fromJson(
                  value.map((k, v) => MapEntry(k.toString(), v)))
              : AccessVerdict.unknownFeature,
        ),
      ),
      content: ((json['content'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) =>
              ContentPost.fromJson(e.map((k, v) => MapEntry(k.toString(), v))))
          .toList(),
    );
  }
}

// ── shared decoding helpers ───────────────────────────────────────────

Map<String, dynamic>? _map(dynamic value) =>
    value is Map ? value.map((k, v) => MapEntry(k.toString(), v)) : null;

List<String> _stringList(dynamic value) => value is List
    ? value.map((e) => e.toString()).where((e) => e.isNotEmpty).toList()
    : const [];

Map<String, String> _stringMap(dynamic value) => value is Map
    ? value.map((k, v) => MapEntry(k.toString(), v.toString()))
    : const {};

String? _nonEmpty(dynamic value) {
  final s = value?.toString();
  return (s == null || s.isEmpty) ? null : s;
}
