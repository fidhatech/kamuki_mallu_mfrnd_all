/// How the call reads from the signed-in account's side. The backend's
/// `role` is `caller` or `provider`; the log renders it the way a native
/// phone dialer would — an outgoing arrow for calls you placed, incoming for
/// calls you received — because that vernacular is already understood.
enum CallDirection { outgoing, incoming }

CallDirection _directionFrom(String? role) =>
    role == 'provider' ? CallDirection.incoming : CallDirection.outgoing;

/// How the call ended. `ended` is the only outcome that was ever actually
/// connected — everything else never got media flowing.
enum CallOutcome {
  ended,
  missed,
  rejected,
  cancelled,
  ongoing,
  ringing,
  unknown
}

CallOutcome _outcomeFrom(String? status) {
  switch (status) {
    case 'ended':
      return CallOutcome.ended;
    case 'missed':
      return CallOutcome.missed;
    case 'rejected':
      return CallOutcome.rejected;
    case 'cancelled':
      return CallOutcome.cancelled;
    case 'ongoing':
      return CallOutcome.ongoing;
    case 'ringing':
      return CallOutcome.ringing;
    default:
      return CallOutcome.unknown;
  }
}

/// One row of `GET /api/calls` — a user's outgoing history or a creator's
/// received-call history, same shape either side. Mirrors the flattened
/// `peer*` convention [ChatThread] uses; matches `GET /api/chat/sessions/{id}`
/// in spirit (a receipt for a timed, billed interaction) but is its own
/// endpoint rather than reusing chat's.
class CallHistoryEntry {
  const CallHistoryEntry({
    required this.id,
    required this.direction,
    required this.peerId,
    required this.peerName,
    this.peerPhotoId,
    this.peerPhotoUrl,
    required this.callType,
    required this.outcome,
    required this.ratePerMinute,
    required this.minutesBilled,
    required this.creditsSpent,
    this.blockSeconds = 60,
    this.endReason,
    this.startedAt,
    this.endedAt,
    required this.createdAt,
  });

  final String id;
  final CallDirection direction;

  final String peerId;
  final String peerName;

  /// An id, not a URL — resolve with `GET /api/media/{id}/view-url` and
  /// cache by id, same as everywhere else a peer photo appears.
  final String? peerPhotoId;
  final String? peerPhotoUrl;

  /// `"audio"` or `"video"`.
  final String callType;
  final CallOutcome outcome;

  final int ratePerMinute;
  final int minutesBilled;

  /// Derived server-side as `minutesBilled * ratePerMinute` — never computed
  /// again here, so the two numbers can never read differently on the two
  /// sides of the network.
  final int creditsSpent;

  /// Seconds each billed block covered; `minutesBilled` counts blocks.
  final int blockSeconds;

  final String? endReason;
  final DateTime? startedAt;
  final DateTime? endedAt;
  final DateTime createdAt;

  bool get isVideo => callType == 'video';
  bool get wasConnected => outcome == CallOutcome.ended;

  /// A missed/rejected/cancelled call is the one row a caller actually wants
  /// to notice at a glance — same red a phone's native call log uses.
  bool get isMissedLike =>
      outcome == CallOutcome.missed ||
      outcome == CallOutcome.rejected ||
      outcome == CallOutcome.cancelled;

  String get initials {
    final parts = peerName
        .trim()
        .split(RegExp(r'\s+'))
        .where((p) => p.isNotEmpty)
        .toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }

  CallHistoryEntry copyWith({String? peerPhotoUrl}) => CallHistoryEntry(
        id: id,
        direction: direction,
        peerId: peerId,
        peerName: peerName,
        peerPhotoId: peerPhotoId,
        peerPhotoUrl: peerPhotoUrl ?? this.peerPhotoUrl,
        callType: callType,
        outcome: outcome,
        ratePerMinute: ratePerMinute,
        minutesBilled: minutesBilled,
        creditsSpent: creditsSpent,
        blockSeconds: blockSeconds,
        endReason: endReason,
        startedAt: startedAt,
        endedAt: endedAt,
        createdAt: createdAt,
      );

  factory CallHistoryEntry.fromJson(Map<String, dynamic> json) {
    final peer = json['peer'];
    final peerMap = peer is Map
        ? peer.map((k, v) => MapEntry(k.toString(), v))
        : const <String, dynamic>{};
    return CallHistoryEntry(
      id: (json['id'] ?? '').toString(),
      direction: _directionFrom(json['role']?.toString()),
      peerId: (peerMap['id'] ?? '').toString(),
      peerName:
          (peerMap['displayName'] ?? peerMap['name'] ?? 'Someone').toString(),
      peerPhotoId: peerMap['profilePhotoId']?.toString(),
      callType: (json['callType'] ?? 'audio').toString(),
      outcome: _outcomeFrom(json['status']?.toString()),
      // A creator is sent only their side: earnPerBlock / creditsEarned, never
      // the caller's price. Either way, these hold what THIS account moved.
      ratePerMinute: ((json['ratePerMinute'] ?? json['earnPerBlock']) as num?)?.toInt() ?? 0,
      minutesBilled: (json['minutesBilled'] as num?)?.toInt() ?? 0,
      creditsSpent: ((json['creditsSpent'] ?? json['creditsEarned']) as num?)?.toInt() ?? 0,
      blockSeconds: (json['blockSeconds'] as num?)?.toInt() ?? 60,
      endReason: json['endReason']?.toString(),
      startedAt: DateTime.tryParse((json['startedAt'] ?? '').toString()),
      endedAt: DateTime.tryParse((json['endedAt'] ?? '').toString()),
      createdAt: DateTime.tryParse((json['createdAt'] ?? '').toString()) ??
          DateTime.now(),
    );
  }
}
