/// A per-creator subscription paid from the wallet, for an admin-set period (a week by default).
///
/// **Render [active], never [status].** They answer different questions and
/// `status` is the wrong one in both directions: a `cancelled` row can still
/// be `active: true` because the paid week has not run out, and an `active`
/// row can be `active: false` because the nightly tidy-up has not relabelled
/// it yet. `active` is computed from the dates at read time and is always
/// right.
class SubscriptionModel {
  const SubscriptionModel({
    required this.id,
    required this.creatorId,
    required this.status,
    required this.active,
    this.priceCredits = 0,
    this.periodDays = 7,
    this.creatorName,
    this.creatorPhotoId,
    this.startedAt,
    this.expiresAt,
    this.cancelledAt,
    this.autoRenew = false,
  });

  final String id;
  final String creatorId;

  /// `active` · `cancelled` · `expired`. Bookkeeping, not permission.
  final String status;

  /// Whether access is granted right now. This is what every badge, button
  /// and lock reads.
  final bool active;

  final int priceCredits;

  /// Days the latest payment bought (admin-set per creator).
  final int periodDays;
  final String? creatorName;
  final String? creatorPhotoId;
  final DateTime? startedAt;
  final DateTime? expiresAt;
  final DateTime? cancelledAt;

  /// Exists on the model and is always false today — nothing renews on its
  /// own. Do not build UI implying automatic renewal.
  final bool autoRenew;

  bool get isCancelled => status == 'cancelled';

  /// True while the subscription still grants access but has been cancelled —
  /// the state the confirmation dialog promised ("you'll keep access until…").
  bool get inGracePeriod => isCancelled && active;

  Duration? get remaining {
    final expiry = expiresAt;
    if (expiry == null) return null;
    final left = expiry.difference(DateTime.now());
    return left.isNegative ? Duration.zero : left;
  }

  factory SubscriptionModel.fromJson(Map<String, dynamic> json) {
    final creator = json['creator'];
    final creatorMap = creator is Map
        ? creator.map((k, v) => MapEntry(k.toString(), v))
        : const <String, dynamic>{};
    return SubscriptionModel(
      id: (json['id'] ?? '').toString(),
      creatorId: (json['creatorId'] ?? creatorMap['id'] ?? '').toString(),
      status: (json['status'] ?? '').toString(),
      active: json['active'] == true,
      priceCredits: (json['priceCredits'] as num?)?.toInt() ?? 0,
      periodDays: (json['periodDays'] as num?)?.toInt() ?? 7,
      creatorName: creatorMap['displayName']?.toString() ??
          creatorMap['name']?.toString(),
      creatorPhotoId: creatorMap['profilePhotoId']?.toString(),
      startedAt: DateTime.tryParse((json['startedAt'] ?? '').toString()),
      expiresAt: DateTime.tryParse((json['expiresAt'] ?? '').toString()),
      cancelledAt: DateTime.tryParse((json['cancelledAt'] ?? '').toString()),
      autoRenew: json['autoRenew'] == true,
    );
  }
}

/// A subscriber row on the creator's console. Includes people who cancelled
/// but whose paid period has not run out — they still have access, and they
/// are still subscribers until `expiresAt`.
class SubscriberEntry {
  const SubscriberEntry({
    required this.subscriptionId,
    required this.userId,
    required this.userName,
    required this.status,
    this.earnedCredits = 0,
    this.startedAt,
    this.expiresAt,
  });

  final String subscriptionId;
  final String userId;
  final String userName;
  final String status;
  /// What the creator earns each period from this subscriber — net of the
  /// platform's cut. Creators are never sent what the fan pays.
  final int earnedCredits;
  final DateTime? startedAt;
  final DateTime? expiresAt;

  bool get isCancelled => status == 'cancelled';

  factory SubscriberEntry.fromJson(Map<String, dynamic> json) {
    final user = json['user'];
    final userMap = user is Map
        ? user.map((k, v) => MapEntry(k.toString(), v))
        : const <String, dynamic>{};
    return SubscriberEntry(
      subscriptionId: (json['subscriptionId'] ?? json['id'] ?? '').toString(),
      userId: (userMap['id'] ?? '').toString(),
      userName: (userMap['name'] ?? 'Someone').toString(),
      status: (json['status'] ?? '').toString(),
      earnedCredits: (json['creatorCredits'] as num?)?.toInt() ?? 0,
      startedAt: DateTime.tryParse((json['startedAt'] ?? '').toString()),
      expiresAt: DateTime.tryParse((json['expiresAt'] ?? '').toString()),
    );
  }
}
