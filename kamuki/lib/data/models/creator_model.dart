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

/// A creator's effective prices, set by the platform (admins only — a
/// creator can't change them). `null` means the feature isn't priced, so it
/// isn't offered at all; `0` is a real, free price.
class CreatorPricing {
  const CreatorPricing({
    this.audioPerMinute,
    this.videoPerMinute,
    this.chatPerMinute,
    this.subscriptionWeekly,
    this.blockSeconds = const {},
    this.subscriptionPeriodDays = 7,
  });

  /// Days one [subscriptionWeekly] payment buys (the name predates
  /// admin-set periods; it is the price per period).
  final int subscriptionPeriodDays;

  /// Seconds one timed price buys, per stream (60 when absent): a price is
  /// "per block", and admins can make a block 10 seconds or an hour.
  final Map<String, int> blockSeconds;

  int blockFor(String feature) => blockSeconds[feature] ?? 60;

  final int? audioPerMinute;
  final int? videoPerMinute;
  final int? chatPerMinute;
  final int? subscriptionWeekly;

  int? rateFor(String feature) {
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

  factory CreatorPricing.fromJson(Map<String, dynamic>? json, [Map<String, dynamic>? blocks, Object? periodDays]) {
    if (json == null) return const CreatorPricing();
    return CreatorPricing(
      subscriptionPeriodDays: (periodDays as num?)?.toInt() ?? 7,
      blockSeconds: {
        for (final e in (blocks ?? const {}).entries)
          if (e.value is num) e.key: (e.value as num).toInt(),
      },
      audioPerMinute: (json['audioPerMinute'] as num?)?.toInt(),
      videoPerMinute: (json['videoPerMinute'] as num?)?.toInt(),
      chatPerMinute: (json['chatPerMinute'] as num?)?.toInt(),
      subscriptionWeekly: (json['subscriptionWeekly'] as num?)?.toInt(),
    );
  }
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
    this.busy = false,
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

  /// On a call (or being rung) with someone else right now. The card shows
  /// "In another call" and holds the call buttons; `creators:changed` fires
  /// when it flips, so the list refreshes on its own.
  final bool busy;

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
        busy: json['busy'] == true,
        profilePhotoUrl: _nonEmpty(json['profilePhotoUrl']),
        pricing: CreatorPricing.fromJson(
          _map(json['pricing']), _map(json['billingBlockSeconds']), json['subscriptionPeriodDays']),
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
    this.busy = false,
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

  /// On another call right now — see [CreatorSummary.busy].
  final bool busy;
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
      busy: json['busy'] == true,
      profilePhotoUrl: _nonEmpty(json['profilePhotoUrl']),
      coverPhotoUrl: _nonEmpty(json['coverPhotoUrl']),
      pricing: CreatorPricing.fromJson(
          _map(json['pricing']), _map(json['billingBlockSeconds']), json['subscriptionPeriodDays']),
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
