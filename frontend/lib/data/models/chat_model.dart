import 'content_model.dart';

/// A conversation. Exactly one per (user, creator) pair, and it lives forever.
class ChatThread {
  const ChatThread({
    required this.id,
    required this.userId,
    required this.creatorId,
    required this.peerId,
    required this.peerName,
    this.peerPhotoId,
    this.peerPhotoUrl,
    this.lastMessageAt,
    this.lastMessagePreview,
    this.unreadCount = 0,
  });

  final String id;
  final String userId;
  final String creatorId;

  /// `peer` is always the other person, whichever side you are on.
  final String peerId;
  final String peerName;

  /// An id, not a URL — resolve it with `GET /api/media/{id}/view-url` and
  /// cache by id. The inbox does not presign it, because most inboxes render
  /// an avatar you already have.
  final String? peerPhotoId;

  /// Filled in locally once the id above has been resolved.
  final String? peerPhotoUrl;

  final DateTime? lastMessageAt;
  final String? lastMessagePreview;

  /// Already scoped to the caller's side — there is only one counter in the
  /// response, so there is nothing to choose between.
  final int unreadCount;

  ChatThread copyWith({
    DateTime? lastMessageAt,
    String? lastMessagePreview,
    int? unreadCount,
    String? peerPhotoUrl,
  }) =>
      ChatThread(
        id: id,
        userId: userId,
        creatorId: creatorId,
        peerId: peerId,
        peerName: peerName,
        peerPhotoId: peerPhotoId,
        peerPhotoUrl: peerPhotoUrl ?? this.peerPhotoUrl,
        lastMessageAt: lastMessageAt ?? this.lastMessageAt,
        lastMessagePreview: lastMessagePreview ?? this.lastMessagePreview,
        unreadCount: unreadCount ?? this.unreadCount,
      );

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

  factory ChatThread.fromJson(Map<String, dynamic> json) {
    final peer = json['peer'];
    final peerMap = peer is Map
        ? peer.map((k, v) => MapEntry(k.toString(), v))
        : const <String, dynamic>{};
    return ChatThread(
      id: (json['id'] ?? '').toString(),
      userId: (json['userId'] ?? '').toString(),
      creatorId: (json['creatorId'] ?? '').toString(),
      peerId: (peerMap['id'] ?? '').toString(),
      peerName:
          (peerMap['displayName'] ?? peerMap['name'] ?? 'Someone').toString(),
      peerPhotoId: peerMap['profilePhotoId']?.toString(),
      lastMessageAt:
          DateTime.tryParse((json['lastMessageAt'] ?? '').toString()),
      lastMessagePreview: json['lastMessagePreview']?.toString(),
      unreadCount: (json['unreadCount'] as num?)?.toInt() ?? 0,
    );
  }
}

/// Delivery state of an outgoing message. A missing ack does **not** mean the
/// send failed — the server persists before broadcasting, so the row may
/// exist while the ack was lost in a dropped socket.
enum MessageStatus { sending, stalled, sent, failed }

/// A row in a thread. `system` rows are written by the server to record what
/// happened ("Session ended — 4 minute(s) billed"); they are how a user sees
/// what a conversation cost without leaving it, and they render centred and
/// muted rather than as a bubble from either party.
class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.threadId,
    required this.senderId,
    required this.type,
    this.body,
    this.mediaId,
    this.media,
    this.mediaExpired = false,
    this.sessionId,
    this.clientMessageId,
    this.readAt,
    this.createdAt,
    this.status = MessageStatus.sent,
  });

  final String id;
  final String threadId;
  final String senderId;

  /// `text` · `image` · `video` · `system`.
  final String type;

  final String? body;
  final String? mediaId;
  final MediaRef? media;

  /// A normal render state, not an error: the message stays in the transcript
  /// forever, only the bytes go after 24 hours.
  final bool mediaExpired;

  final String? sessionId;
  final String? clientMessageId;
  final DateTime? readAt;
  final DateTime? createdAt;

  /// Local-only. Never comes off the wire.
  final MessageStatus status;

  bool get isSystem => type == 'system';
  bool get isMedia => type == 'image' || type == 'video';
  bool get isPending =>
      status == MessageStatus.sending || status == MessageStatus.stalled;

  ChatMessage copyWith({
    String? id,
    DateTime? createdAt,
    MessageStatus? status,
    MediaRef? media,
    DateTime? readAt,
  }) =>
      ChatMessage(
        id: id ?? this.id,
        threadId: threadId,
        senderId: senderId,
        type: type,
        body: body,
        mediaId: mediaId,
        media: media ?? this.media,
        mediaExpired: mediaExpired,
        sessionId: sessionId,
        clientMessageId: clientMessageId,
        readAt: readAt ?? this.readAt,
        createdAt: createdAt ?? this.createdAt,
        status: status ?? this.status,
      );

  /// An optimistic row drawn the instant the user hits send.
  factory ChatMessage.optimistic({
    required String threadId,
    required String senderId,
    required String clientMessageId,
    String type = 'text',
    String? body,
    String? mediaId,
    MediaRef? media,
  }) =>
      ChatMessage(
        id: 'local:$clientMessageId',
        threadId: threadId,
        senderId: senderId,
        type: type,
        body: body,
        mediaId: mediaId,
        media: media,
        clientMessageId: clientMessageId,
        createdAt: DateTime.now(),
        status: MessageStatus.sending,
      );

  factory ChatMessage.fromJson(Map<String, dynamic> json) => ChatMessage(
        id: (json['id'] ?? '').toString(),
        threadId: (json['threadId'] ?? '').toString(),
        senderId: (json['senderId'] ?? '').toString(),
        type: (json['type'] ?? 'text').toString(),
        body: json['body']?.toString(),
        mediaId: json['mediaId']?.toString(),
        media: json['media'] is Map
            ? MediaRef.fromJson((json['media'] as Map)
                .map((k, v) => MapEntry(k.toString(), v)))
            : null,
        mediaExpired: json['mediaExpired'] == true,
        sessionId: json['sessionId']?.toString(),
        clientMessageId: json['clientMessageId']?.toString(),
        readAt: DateTime.tryParse((json['readAt'] ?? '').toString()),
        createdAt: DateTime.tryParse((json['createdAt'] ?? '').toString()),
        status: MessageStatus.sent,
      );
}

/// Why a billed chat session ended.
enum ChatEndReason {
  endedByParticipant,
  insufficientBalance,
  idleTimeout,
  serverRestart,
  unknown,
}

ChatEndReason chatEndReasonFrom(String? raw) {
  switch (raw) {
    case 'ended_by_participant':
      return ChatEndReason.endedByParticipant;
    case 'insufficient_balance':
      return ChatEndReason.insufficientBalance;
    case 'idle_timeout':
      return ChatEndReason.idleTimeout;
    case 'server_restart':
      return ChatEndReason.serverRestart;
    default:
      return ChatEndReason.unknown;
  }
}

/// One billed stretch of talking inside a thread. Minutes long, not forever.
class ChatSessionInfo {
  const ChatSessionInfo({
    this.id,
    this.threadId,
    this.ratePerMinute = 0,
    this.minutesBilled = 0,
    this.blockSeconds = 60,
    this.earning = false,
    this.free = false,
    this.resumed = false,
    this.startedAt,
    this.endedAt,
    this.endReason,
  });

  /// Null on a free creator — and that is by design, not an error. A client
  /// that waits for an id before enabling the composer hangs forever.
  final String? id;

  final String? threadId;
  /// Coins per block as this side sees it: the price for the user, only the
  /// creator's earnings for the creator (the server never sends them the price).
  final int ratePerMinute;
  final int minutesBilled;
  final int blockSeconds;

  /// True on the creator's side, where the rate is what they earn.
  final bool earning;
  final bool free;
  final bool resumed;
  final DateTime? startedAt;
  final DateTime? endedAt;
  final ChatEndReason? endReason;

  bool get isLive => free || (id != null && endedAt == null);

  factory ChatSessionInfo.fromJson(Map<String, dynamic> json) =>
      ChatSessionInfo(
        id: json['sessionId']?.toString() ?? json['id']?.toString(),
        threadId: json['threadId']?.toString(),
        ratePerMinute: ((json['ratePerMinute'] ?? json['earnPerBlock']) as num?)?.toInt() ?? 0,
        minutesBilled: (json['minutesBilled'] as num?)?.toInt() ?? 0,
        blockSeconds: (json['blockSeconds'] as num?)?.toInt() ?? 60,
        earning: json.containsKey('earnPerBlock'),
        free: json['free'] == true,
        resumed: json['resumed'] == true,
        startedAt: DateTime.tryParse((json['startedAt'] ?? '').toString()),
        endedAt: DateTime.tryParse((json['endedAt'] ?? '').toString()),
        endReason: json['endReason'] == null
            ? null
            : chatEndReasonFrom(json['endReason'].toString()),
      );
}
