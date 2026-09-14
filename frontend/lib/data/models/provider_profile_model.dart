import 'creator_model.dart';

/// Where a creator stands with the platform.
///
/// A creator is live from the moment they sign up — `approved` is the default
/// and the overwhelmingly common case. The only transition that happens in
/// practice is an **admin suspension**, which lands as `rejected`. Uploading a
/// new voice sample does not change this state in either direction.
enum VerificationState {
  /// The normal console.
  approved,

  /// Suspended. Hidden from discovery; calls and chat closed. Only an admin
  /// can lift it — re-uploading anything will not.
  rejected,

  /// Reserved for a future review queue. Nothing sets these today.
  unverified,
  pending,
}

VerificationState verificationStateFrom(String? raw) {
  switch (raw) {
    case 'rejected':
      return VerificationState.rejected;
    case 'pending':
      return VerificationState.pending;
    case 'unverified':
      return VerificationState.unverified;
    default:
      return VerificationState.approved;
  }
}

class VerificationInfo {
  const VerificationInfo({
    required this.state,
    this.voiceSampleId,
    this.reviewedAt,
    this.rejectionReason,
  });

  final VerificationState state;
  final String? voiceSampleId;
  final DateTime? reviewedAt;

  /// Shown prominently when suspended, alongside a plain statement that
  /// re-uploading will not lift it.
  final String? rejectionReason;

  bool get isLive => state == VerificationState.approved;
  bool get isSuspended => state == VerificationState.rejected;
  bool get hasVoiceSample => voiceSampleId != null && voiceSampleId!.isNotEmpty;

  factory VerificationInfo.fromJson(Map<String, dynamic>? json) {
    if (json == null) {
      return const VerificationInfo(state: VerificationState.approved);
    }
    return VerificationInfo(
      state: verificationStateFrom(json['state']?.toString()),
      voiceSampleId: json['voiceSampleId']?.toString(),
      reviewedAt: DateTime.tryParse((json['reviewedAt'] ?? '').toString()),
      rejectionReason: json['rejectionReason']?.toString(),
    );
  }
}

/// `GET /api/provider/me` — the creator's full profile, including everything
/// the public view hides: date of birth, media a suspension has hidden, the
/// verification state and the suspension reason.
class ProviderProfile {
  const ProviderProfile({
    required this.userId,
    required this.name,
    required this.displayName,
    this.bio,
    this.profilePhotoId,
    this.coverPhotoId,
    this.gender,
    this.dateOfBirth,
    this.age,
    this.languages = const [],
    this.categories = const [],
    this.pricing = const CreatorPricing(),
    this.accessRules = const {},
    this.availability = const CreatorAvailability(),
    this.verification = const VerificationInfo(
      state: VerificationState.approved,
    ),
    this.stats = const CreatorStats(),
    this.onboarded = false,
  });

  final String userId;
  final String name;
  final String displayName;
  final String? bio;
  final String? profilePhotoId;
  final String? coverPhotoId;
  final String? gender;
  final DateTime? dateOfBirth;
  final int? age;
  final List<String> languages;
  final List<String> categories;
  final CreatorPricing pricing;

  /// Per-feature rule: `open` or `subscribers_only`.
  final Map<String, String> accessRules;

  final CreatorAvailability availability;
  final VerificationInfo verification;
  final CreatorStats stats;

  /// Set once, by `POST /api/provider/me/complete-onboarding`, when the
  /// signup wizard's pricing + availability steps are done. Drives whether a
  /// returning creator lands in the wizard or the Studio.
  final bool onboarded;

  bool subscribersOnly(String feature) =>
      accessRules[feature] == 'subscribers_only';

  ProviderProfile copyWith({
    CreatorPricing? pricing,
    Map<String, String>? accessRules,
    CreatorAvailability? availability,
  }) =>
      ProviderProfile(
        userId: userId,
        name: name,
        displayName: displayName,
        bio: bio,
        profilePhotoId: profilePhotoId,
        coverPhotoId: coverPhotoId,
        gender: gender,
        dateOfBirth: dateOfBirth,
        age: age,
        languages: languages,
        categories: categories,
        pricing: pricing ?? this.pricing,
        accessRules: accessRules ?? this.accessRules,
        availability: availability ?? this.availability,
        verification: verification,
        stats: stats,
      );

  factory ProviderProfile.fromJson(Map<String, dynamic> json) {
    Map<String, dynamic>? sub(String key) => json[key] is Map
        ? (json[key] as Map).map((k, v) => MapEntry(k.toString(), v))
        : null;
    return ProviderProfile(
      userId: (json['userId'] ?? json['id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      displayName: (json['displayName'] ?? json['name'] ?? '').toString(),
      bio: json['bio']?.toString(),
      profilePhotoId: json['profilePhotoId']?.toString(),
      coverPhotoId: json['coverPhotoId']?.toString(),
      gender: json['gender']?.toString(),
      dateOfBirth: DateTime.tryParse((json['dateOfBirth'] ?? '').toString()),
      age: (json['age'] as num?)?.toInt(),
      languages: ((json['languages'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(),
      categories: ((json['categories'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(),
      pricing: CreatorPricing.fromJson(sub('pricing')),
      accessRules: json['access'] is Map
          ? (json['access'] as Map)
              .map((k, v) => MapEntry(k.toString(), v.toString()))
          : const {},
      availability: CreatorAvailability.fromJson(sub('availability')),
      verification: VerificationInfo.fromJson(sub('verification')),
      stats: CreatorStats.fromJson(sub('stats')),
      onboarded: json['onboarded'] as bool? ?? false,
    );
  }
}
