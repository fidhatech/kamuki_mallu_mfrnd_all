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
  });

  final String id;
  final String phone;
  final String name;
  final String role;
  final String? email;

  factory UserModel.fromJson(Map<String, dynamic> json) {
    final email = json['email'];
    return UserModel(
      id: (json['id'] ?? json['_id'] ?? '').toString(),
      phone: (json['phone'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      role: (json['role'] ?? 'user').toString(),
      email: email is String && email.trim().isNotEmpty ? email.trim() : null,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'phone': phone,
        'name': name,
        'role': role,
        if (email != null) 'email': email,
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
