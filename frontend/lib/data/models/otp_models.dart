import 'user_model.dart';

/// A delivery channel the backend actually has configured, from
/// `GET /api/auth/otp/channels`. Never hardcode this list: WhatsApp appears
/// here the moment it is provisioned server-side, and requesting a channel
/// that isn't listed returns `400`.
class OtpChannel {
  const OtpChannel({required this.name, required this.label});

  final String name;
  final String label;

  factory OtpChannel.fromJson(Map<String, dynamic> json) => OtpChannel(
        name: (json['name'] ?? '').toString(),
        label: (json['label'] ?? json['name'] ?? '').toString(),
      );

  bool get isWhatsApp => name == 'whatsapp';

  /// Copy for the fallback button. WhatsApp re-delivers the *same* code, so
  /// it is worded as a re-delivery rather than "send a new code".
  String get resendLabel => isWhatsApp ? 'Get it on WhatsApp' : 'Resend $label';
}

/// The list returned by `GET /api/auth/otp/channels`.
class OtpChannels {
  const OtpChannels({required this.channels, required this.defaultChannel});

  final List<OtpChannel> channels;
  final String defaultChannel;

  factory OtpChannels.fromJson(Map<String, dynamic> json) {
    final raw = json['channels'];
    return OtpChannels(
      channels: raw is List
          ? raw
              .whereType<Map<String, dynamic>>()
              .map(OtpChannel.fromJson)
              .where((c) => c.name.isNotEmpty)
              .toList()
          : const [],
      defaultChannel: (json['default'] ?? 'sms').toString(),
    );
  }
}

/// A live sign-in attempt. One challenge can be delivered over several
/// channels, but it always carries the *same* code — expiry and the attempt
/// counter are attached to the challenge, not to a delivery.
class OtpChallenge {
  const OtpChallenge({
    required this.challengeId,
    required this.phone,
    required this.expiresAt,
    required this.resendAvailableAt,
    this.channel,
  });

  final String challengeId;
  final String phone;
  final DateTime expiresAt;

  /// Absolute instant, not a duration: the server's cooldown is authoritative
  /// and has to survive the app being killed and relaunched.
  final DateTime resendAvailableAt;

  /// `null` when nothing was sent — the number is a bypass entry and accepts
  /// its fixed code. The user-facing copy has to cope with that.
  final String? channel;

  factory OtpChallenge.fromJson(
    Map<String, dynamic> json, {
    String? phone,
    OtpChallenge? previous,
  }) {
    final now = DateTime.now();
    final id = (json['challengeId'] ?? '').toString();
    final channel = json['channel'];
    return OtpChallenge(
      // `/otp/resend` re-delivers an existing challenge and need not echo the
      // id back; fall back to the one we already hold.
      challengeId: id.isNotEmpty ? id : (previous?.challengeId ?? ''),
      phone: (json['phone'] ?? phone ?? previous?.phone ?? '').toString(),
      expiresAt: _seconds(json['expiresInSeconds']) != null
          ? now.add(Duration(seconds: _seconds(json['expiresInSeconds'])!))
          : (previous?.expiresAt ?? now.add(const Duration(seconds: 300))),
      resendAvailableAt: now.add(
        Duration(seconds: _seconds(json['resendAvailableInSeconds']) ?? 60),
      ),
      channel: channel is String && channel.isNotEmpty ? channel : null,
    );
  }

  bool get isExpired => !DateTime.now().isBefore(expiresAt);

  /// Whole seconds left on the server-driven resend cooldown. Drive the
  /// countdown from this rather than running an independent 60-second timer.
  int get secondsUntilResend {
    final remaining = resendAvailableAt.difference(DateTime.now()).inSeconds;
    return remaining > 0 ? remaining : 0;
  }

  /// True when nothing was delivered because the number is a bypass entry.
  bool get isBypass => channel == null;

  /// Persisted so a process death mid-flow doesn't cost the user one of their
  /// five hourly requests. A challenge id is not a secret.
  Map<String, dynamic> toJson() => {
        'challengeId': challengeId,
        'phone': phone,
        'expiresAtEpochMs': expiresAt.millisecondsSinceEpoch,
        'resendAvailableAtEpochMs': resendAvailableAt.millisecondsSinceEpoch,
        'channel': channel,
      };

  factory OtpChallenge.fromStored(Map<String, dynamic> json) => OtpChallenge(
        challengeId: (json['challengeId'] ?? '').toString(),
        phone: (json['phone'] ?? '').toString(),
        expiresAt: DateTime.fromMillisecondsSinceEpoch(
          _seconds(json['expiresAtEpochMs']) ?? 0,
        ),
        resendAvailableAt: DateTime.fromMillisecondsSinceEpoch(
          _seconds(json['resendAvailableAtEpochMs']) ?? 0,
        ),
        channel: json['channel'] as String?,
      );

  static int? _seconds(Object? value) {
    if (value is int) return value;
    if (value is num) return value.toInt();
    return int.tryParse('${value ?? ''}');
  }
}

/// A signed-in session: the 30-day JWT plus the account it belongs to.
class AuthSession {
  const AuthSession({required this.token, required this.user, this.welcomeBonus = 0});
  final String token;
  final UserModel user;

  /// Free coins credited when this account was created (0 when the admin has
  /// the welcome bonus off). Only a fresh signup carries it.
  final int welcomeBonus;
}

/// `POST /api/auth/otp/verify` and `POST /api/auth/google` answer with one of
/// two shapes. Branch on [isNewUser]: an existing account hands back a
/// [session], an unknown number or Google account hands back a short-lived
/// [signupToken] to finish signing up with.
class OtpVerifyResult {
  const OtpVerifyResult._({
    required this.isNewUser,
    this.session,
    this.signupToken,
    this.phone,
    this.name,
    this.email,
  });

  final bool isNewUser;
  final AuthSession? session;

  /// Proves control of a phone number and nothing else. It expires in 15
  /// minutes, is rejected by every authenticated route, and must stay in
  /// memory — never in an `Authorization` header, never on disk.
  final String? signupToken;
  final String? phone;

  /// Google / Apple sign-in only: the profile name (always null for Apple)
  /// and verified email, to prefill the signup form.
  final String? name;
  final String? email;

  factory OtpVerifyResult.fromJson(Map<String, dynamic> json) {
    final isNewUser = json['isNewUser'] == true;
    if (isNewUser) {
      return OtpVerifyResult._(
        isNewUser: true,
        signupToken: (json['signupToken'] ?? '').toString(),
        phone: (json['phone'] ?? '').toString(),
        name: json['name'] as String?,
        email: json['email'] as String?,
      );
    }
    return OtpVerifyResult._(
      isNewUser: false,
      session: AuthSession(
        token: (json['token'] ?? '').toString(),
        user: UserModel.fromJson(
          (json['user'] as Map<String, dynamic>?) ?? const {},
        ),
      ),
    );
  }
}
