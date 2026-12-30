/// The `user` object returned by `/api/auth/otp/verify`,
/// `/api/auth/signup/complete` and `/api/auth/me`.
///
/// Phone is the stable identifier for a mobile account. [email] is optional
/// profile data — it is `null` for anyone who didn't volunteer one and is
/// never a credential — so display [phone], not [email].
class UserModel {
  const UserModel({
    required this.id,
    required this.phone,
    required this.name,
    required this.role,
    this.email,
    this.profilePhotoId,
    this.dateOfBirth,
    this.profileComplete = true,
    this.signInMethod = 'phone',
  });

  final String id;
  final String phone;
  final String name;
  final String role;
  final String? email;

  /// Account-level avatar (`PATCH /api/auth/me`) — an id, not a URL, same
  /// resolve-and-cache-by-id convention as every other photo in the app. A
  /// `service_provider` also has a separate, public-facing photo on their
  /// creator profile (`ProviderProfile.profilePhotoId`); this is the fallback
  /// other people's clients use when that one is unset, and the only photo a
  /// plain `user` has at all.
  final String? profilePhotoId;

  /// `YYYY-MM-DD`, plain `user` accounts only — a `service_provider`'s date of
  /// birth lives on their creator profile instead (`ProviderProfile`), fetched
  /// separately, since only a derived age is ever shown publicly for that role.
  final String? dateOfBirth;

  /// Whether the onboarding wizard is done. A `user` is complete once
  /// [dateOfBirth] and [profilePhotoId] are both set; a `service_provider`
  /// also needs pricing + availability confirmed, which this already reflects
  /// server-side — see `authService.sanitizeUser`. Drives whether the app
  /// gates into the wizard or the home shell.
  final bool profileComplete;

  /// `phone`, `google` or `apple` — how this account signs in. Deleting an
  /// `apple` account also revokes its Sign in with Apple tokens.
  final String signInMethod;

  factory UserModel.fromJson(Map<String, dynamic> json) {
    final email = json['email'];
    return UserModel(
      id: (json['id'] ?? json['_id'] ?? '').toString(),
      phone: (json['phone'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      role: (json['role'] ?? 'user').toString(),
      email: email is String && email.trim().isNotEmpty ? email.trim() : null,
      profilePhotoId: json['profilePhotoId']?.toString(),
      dateOfBirth: json['dateOfBirth']?.toString(),
      profileComplete: json['profileComplete'] as bool? ?? true,
      signInMethod: (json['signInMethod'] ?? 'phone').toString(),
    );
  }

  UserModel copyWith({
    String? profilePhotoId,
    String? dateOfBirth,
    bool? profileComplete,
  }) =>
      UserModel(
        id: id,
        phone: phone,
        name: name,
        role: role,
        email: email,
        profilePhotoId: profilePhotoId ?? this.profilePhotoId,
        dateOfBirth: dateOfBirth ?? this.dateOfBirth,
        profileComplete: profileComplete ?? this.profileComplete,
        signInMethod: signInMethod,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'phone': phone,
        'name': name,
        'role': role,
        if (email != null) 'email': email,
        if (profilePhotoId != null) 'profilePhotoId': profilePhotoId,
        if (dateOfBirth != null) 'dateOfBirth': dateOfBirth,
        'profileComplete': profileComplete,
        'signInMethod': signInMethod,
      };

  bool get isServiceProvider => role == 'service_provider';

  /// First-name-ish label for greetings; falls back to the phone number for
  /// accounts created without a name (bypass entries always carry one).
  String get firstName {
    final trimmed = name.trim();
    if (trimmed.isEmpty) return phone;
    return trimmed.split(RegExp(r'\s+')).first;
  }

  /// What to show under the name on the profile card.
  String get handle => phone.isNotEmpty ? phone : (email ?? '');

  /// A two-letter monogram for avatars.
  String get initials {
    final parts =
        name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }
}
