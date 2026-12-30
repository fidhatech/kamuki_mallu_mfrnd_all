import 'dart:async';
import 'dart:math';

import 'package:get/get.dart';

import '../core/config/app_config.dart';
import '../core/network/api_exception.dart';
import '../core/network/socket_service.dart';
import '../data/models/chat_model.dart';
import '../data/models/content_model.dart';
import '../data/repositories/chat_repository.dart';
import 'chat_inbox_controller.dart';
import 'wallet_controller.dart';

/// Where the billed session stands. `none` and `ended` look the same to the
/// server; they read differently to the user, which is why they are separate.
enum ChatSessionState { none, starting, live, ended }

/// One open conversation.
///
/// Chat is a call that you type: a timed session billed per minute at the
/// creator's `chatPerMinute`, with the same lifecycle a call has. It starts,
/// it ticks, it ends — because someone ended it, because the wallet ran dry,
/// because nobody typed for three minutes, or because the server restarted.
///
/// Three things here are easy to get wrong and are handled deliberately:
///
/// * **Free creators.** `chatPerMinute: 0` means no session and no billing at
///   all; `chat:session:started` answers `sessionId: null, free: true`. A
///   composer that waits for a session id hangs forever on a free creator.
/// * **Optimistic sends.** Every message carries a `clientMessageId` so the
///   ack can be matched back to the row we drew, and so a retry is safe — the
///   server returns the *original* message with `duplicate: true` rather than
///   posting a second one.
/// * **Reconnects.** A dropped socket ends the billed session server-side, on
///   purpose: a user whose phone lost signal must not keep paying. We backfill
///   the transcript over REST and then *ask* before starting a new session.
class ChatThreadController extends GetxController {
  ChatThreadController({
    required ChatRepository repository,
    required SocketService socket,
    required WalletController wallet,
    required ChatInboxController inbox,
    required this.threadId,
    required this.peerId,
    required this.peerName,
    required this.myUserId,
    required this.chatRatePerMinute,
    int chatBlockSeconds = 60,
  })  : _repo = repository,
        blockSeconds = chatBlockSeconds.obs,
        _socket = socket,
        _wallet = wallet,
        _inbox = inbox;

  final ChatRepository _repo;
  final SocketService _socket;
  final WalletController _wallet;
  final ChatInboxController _inbox;

  final String threadId;
  final String peerId;
  final String peerName;
  final String myUserId;

  /// The creator's advertised chat rate, known before any session exists.
  /// `0` means free — show "Free", never "0/min", which reads like a bug.
  final int chatRatePerMinute;

  // ── Transcript ────────────────────────────────────────────────────

  /// Oldest → newest, which is display order. The API returns newest first
  /// because a chat screen loads the bottom and pages backwards.
  final RxList<ChatMessage> messages = <ChatMessage>[].obs;

  final RxBool loadingHistory = false.obs;
  final RxBool loadingOlder = false.obs;
  final RxnString error = RxnString();

  String? _historyCursor;
  bool _historyExhausted = false;

  // ── Session ───────────────────────────────────────────────────────

  final Rx<ChatSessionState> sessionState = ChatSessionState.none.obs;
  final RxnString sessionId = RxnString();
  final RxInt ratePerMinute = 0.obs;
  final RxInt minutesBilled = 0.obs;

  /// Seconds one [ratePerMinute] buys; each block is charged as it starts.
  final RxInt blockSeconds;

  /// True on the creator's side: [ratePerMinute] is what they earn, and there
  /// is no payer balance to show.
  final RxBool earning = false.obs;
  final RxnInt payerBalance = RxnInt();
  final Rxn<ChatEndReason> lastEndReason = Rxn<ChatEndReason>();

  /// Set when the last session ended because the wallet ran out — drives the
  /// top-up CTA that replaces the composer.
  final RxBool needsTopUp = false.obs;

  /// True in the last 30 seconds before the server's idle timeout fires.
  /// Three minutes of silence is easy to hit while someone finds a photo, and
  /// a quiet "still there?" beats a session that simply vanishes.
  final RxBool idleWarning = false.obs;

  /// A hard block on the composer with an explanation — creator unavailable,
  /// blocked, or subscribers-only.
  final RxnString composerBlockedReason = RxnString();
  final RxBool needsSubscription = false.obs;

  final RxBool peerTyping = false.obs;
  final RxBool sending = false.obs;

  /// Free creators never produce a session, so `live` is the wrong question.
  bool get isFree => chatRatePerMinute <= 0;
  bool get canSend =>
      composerBlockedReason.value == null &&
      (isFree || sessionState.value == ChatSessionState.live);

  int get spentThisSession => minutesBilled.value * ratePerMinute.value;

  Timer? _idleTimer;
  Timer? _idleWarningTimer;
  Timer? _typingDebounce;
  final Map<String, Timer> _stallTimers = {};
  final Random _random = Random();

  // ── Lifecycle ─────────────────────────────────────────────────────

  @override
  void onInit() {
    super.onInit();
    _inbox.activeThreadId = threadId;
    _socket
      ..on('chat:message:new', _onMessageNew)
      ..on('chat:message:ack', _onAck)
      ..on('chat:message:read', _onPeerRead)
      ..on('chat:typing', _onTyping)
      ..on('chat:session:started', _onSessionStarted)
      ..on('chat:session:billing-tick', _onBillingTick)
      ..on('chat:session:ended', _onSessionEnded)
      ..on('chat:error', _onError);
    _socket.addConnectListener(_onReconnect);
  }

  // Socket handlers must bind immediately (above), but the transcript fetch
  // must not: it flips `loadingHistory` synchronously, and onInit runs inside
  // the build phase, where marking a listening Obx dirty is an error that
  // leaves the screen black. onReady is the post-frame hook.
  @override
  void onReady() {
    super.onReady();
    loadHistory();
  }

  @override
  void onClose() {
    // Leaving the screen must stop the meter. The server would end the
    // session on disconnect anyway, but the app does not disconnect when a
    // route pops — without this the user pays for a screen they closed.
    if (sessionState.value == ChatSessionState.live &&
        sessionId.value != null) {
      _socket.emit('chat:session:end', {'sessionId': sessionId.value});
    }
    _socket
      ..off('chat:message:new', _onMessageNew)
      ..off('chat:message:ack', _onAck)
      ..off('chat:message:read', _onPeerRead)
      ..off('chat:typing', _onTyping)
      ..off('chat:session:started', _onSessionStarted)
      ..off('chat:session:billing-tick', _onBillingTick)
      ..off('chat:session:ended', _onSessionEnded)
      ..off('chat:error', _onError);
    _socket.removeConnectListener(_onReconnect);
    _idleTimer?.cancel();
    _idleWarningTimer?.cancel();
    _typingDebounce?.cancel();
    for (final timer in _stallTimers.values) {
      timer.cancel();
    }
    _inbox.activeThreadId = null;
    super.onClose();
  }

  // ── History ───────────────────────────────────────────────────────

  Future<void> loadHistory() async {
    loadingHistory.value = true;
    error.value = null;
    try {
      final page = await _repo.messages(threadId, limit: 30);
      messages.assignAll(page.items.reversed); // newest-first → display order
      _historyCursor = page.nextCursor;
      _historyExhausted = !page.hasMore;
      _markReadUpToLatest();
    } on ApiException catch (e) {
      error.value = e.message;
    } finally {
      loadingHistory.value = false;
    }
  }

  /// Pages backwards through older messages.
  Future<void> loadOlder() async {
    if (_historyExhausted || loadingOlder.value) return;
    loadingOlder.value = true;
    try {
      final page = await _repo.messages(threadId, cursor: _historyCursor);
      final seen = messages.map((m) => m.id).toSet();
      final older = page.items.reversed.where((m) => !seen.contains(m.id));
      messages.insertAll(0, older);
      _historyCursor = page.nextCursor;
      _historyExhausted = !page.hasMore;
    } on ApiException catch (_) {
      _historyExhausted = true;
    } finally {
      loadingOlder.value = false;
    }
  }

  /// After a reconnect the transcript is refetched and merged by id — the
  /// socket has no "replay missed events", and REST is the source of truth
  /// for anything that happened while we were not watching.
  Future<void> _onReconnect() async {
    try {
      final page = await _repo.messages(threadId, limit: 50);
      _mergeById(page.items.reversed.toList());
    } catch (_) {
      // A failed backfill leaves the transcript as-is rather than clearing it.
    }
    // The session did not survive the drop, whatever the UI still showed.
    if (sessionState.value == ChatSessionState.live) {
      sessionState.value = ChatSessionState.ended;
      lastEndReason.value = ChatEndReason.endedByParticipant;
      _stopIdleTimers();
    }
  }

  void _mergeById(List<ChatMessage> incoming) {
    final byId = {for (final m in messages) m.id: m};
    for (final message in incoming) {
      if (byId.containsKey(message.id)) continue;
      // Do not resurrect a row we are still holding optimistically.
      final pendingIndex = message.clientMessageId == null
          ? -1
          : messages
              .indexWhere((m) => m.clientMessageId == message.clientMessageId);
      if (pendingIndex >= 0) {
        messages[pendingIndex] = message;
        continue;
      }
      messages.add(message);
    }
    _sortByCreatedAt();
  }

  void _sortByCreatedAt() {
    // Server timestamps decide order. Phone clocks are wrong, sometimes by
    // minutes, so an optimistic row's local time is only a placeholder until
    // the ack replaces it.
    messages.sort((a, b) {
      final at = a.createdAt ?? DateTime.fromMillisecondsSinceEpoch(0);
      final bt = b.createdAt ?? DateTime.fromMillisecondsSinceEpoch(0);
      return at.compareTo(bt);
    });
  }

  // ── Session control ───────────────────────────────────────────────

  /// Starts a billed session. Only ever called from an explicit user action —
  /// never on screen-open and never on reconnect, both of which would spend
  /// the user's money without asking.
  void startSession() {
    if (isFree || sessionState.value == ChatSessionState.starting) return;
    if (sessionState.value == ChatSessionState.live) return;
    needsTopUp.value = false;
    needsSubscription.value = false;
    composerBlockedReason.value = null;
    sessionState.value = ChatSessionState.starting;
    _socket.emit('chat:session:start', {'creatorId': peerId});
  }

  void endSession() {
    final id = sessionId.value;
    if (id == null) return;
    _socket.emit('chat:session:end', {'sessionId': id});
  }

  void _onSessionStarted(dynamic data) {
    final map = _asMap(data);
    if (map['threadId'] != null && map['threadId'].toString() != threadId) {
      return; // a session for a different conversation
    }
    final info = ChatSessionInfo.fromJson(map);
    sessionId.value = info.id;
    ratePerMinute.value = info.ratePerMinute;
    minutesBilled.value = info.minutesBilled;
    blockSeconds.value = info.blockSeconds;
    earning.value = info.earning;
    lastEndReason.value = null;
    needsTopUp.value = false;

    // A free creator answers `sessionId: null, free: true`, and that is a
    // fully working chat — not a failure to start one.
    sessionState.value =
        info.free ? ChatSessionState.none : ChatSessionState.live;
    if (!info.free) _restartIdleTimers();
  }

  void _onBillingTick(dynamic data) {
    final map = _asMap(data);
    if (sessionId.value != null &&
        map['sessionId'] != null &&
        map['sessionId'].toString() != sessionId.value) {
      return;
    }
    minutesBilled.value =
        (map['minutesBilled'] as num?)?.toInt() ?? minutesBilled.value;
    final block = (map['blockSeconds'] as num?)?.toInt();
    if (block != null && block > 0) blockSeconds.value = block;
    final balance = (map['payerBalance'] as num?)?.toInt();
    if (balance != null) {
      payerBalance.value = balance;
      // Authoritative — update the wallet display rather than re-fetching.
      if (_isPayer) _wallet.updateBalance(balance);
    }
  }

  void _onSessionEnded(dynamic data) {
    final map = _asMap(data);
    if (sessionId.value != null &&
        map['sessionId'] != null &&
        map['sessionId'].toString() != sessionId.value) {
      return;
    }
    final reason = chatEndReasonFrom(map['reason']?.toString());
    minutesBilled.value =
        (map['minutesBilled'] as num?)?.toInt() ?? minutesBilled.value;
    lastEndReason.value = reason;
    sessionState.value = ChatSessionState.ended;
    sessionId.value = null;
    _stopIdleTimers();

    // The wallet running out arrives as a state change, not a failed send.
    needsTopUp.value = reason == ChatEndReason.insufficientBalance;
    if (_isPayer) _wallet.load();
  }

  /// Only the user side pays; the creator is credited. The thread's `userId`
  /// is the payer, and on this screen that is us whenever we are not the peer.
  bool get _isPayer => myUserId != peerId;

  // ── Sending ───────────────────────────────────────────────────────

  /// Draws the message immediately, then sends it. The optimistic row is
  /// keyed by [clientMessageId] until the ack promotes it to the server's id
  /// and timestamp.
  void sendText(String body) {
    final trimmed = body.trim();
    if (trimmed.isEmpty || !canSend) return;
    _send(type: 'text', body: trimmed);
  }

  /// Attaching media: the upload and confirm have already happened, and this
  /// only references the confirmed `mediaId`. You can attach only media you
  /// uploaded, and only after confirming it.
  void sendMedia({
    required String mediaId,
    required bool isVideo,
    MediaRef? localPreview,
  }) {
    if (!canSend) return;
    _send(
      type: isVideo ? 'video' : 'image',
      mediaId: mediaId,
      localPreview: localPreview,
    );
  }

  void _send({
    required String type,
    String? body,
    String? mediaId,
    MediaRef? localPreview,
  }) {
    final clientMessageId = _newClientMessageId();
    messages.add(
      ChatMessage.optimistic(
        threadId: threadId,
        senderId: myUserId,
        clientMessageId: clientMessageId,
        type: type,
        body: body,
        mediaId: mediaId,
        media: localPreview,
      ),
    );
    _emitSend(
      clientMessageId: clientMessageId,
      type: type,
      body: body,
      mediaId: mediaId,
    );
    _restartIdleTimers();
  }

  /// Re-sends a stalled or failed message **with the same
  /// `clientMessageId`**. Generating a new one is exactly how you end up
  /// sending the message twice.
  void retry(String clientMessageId) {
    final index =
        messages.indexWhere((m) => m.clientMessageId == clientMessageId);
    if (index < 0) return;
    final message = messages[index];
    messages[index] = message.copyWith(status: MessageStatus.sending);
    _emitSend(
      clientMessageId: clientMessageId,
      type: message.type,
      body: message.body,
      mediaId: message.mediaId,
    );
  }

  void _emitSend({
    required String clientMessageId,
    required String type,
    String? body,
    String? mediaId,
  }) {
    _socket.emit('chat:message:send', {
      'threadId': threadId,
      'type': type,
      if (body != null) 'body': body,
      if (mediaId != null) 'mediaId': mediaId,
      'clientMessageId': clientMessageId,
    });

    // A missing ack does not mean the send failed — the server persists
    // before it broadcasts, so the row may exist while the ack was lost in a
    // dropped socket. Mark it stalled and offer a retry; never delete it.
    _stallTimers[clientMessageId]?.cancel();
    _stallTimers[clientMessageId] = Timer(const Duration(seconds: 10), () {
      final index =
          messages.indexWhere((m) => m.clientMessageId == clientMessageId);
      if (index < 0) return;
      if (messages[index].status == MessageStatus.sending) {
        messages[index] =
            messages[index].copyWith(status: MessageStatus.stalled);
      }
    });
  }

  void _onAck(dynamic data) {
    final map = _asMap(data);
    final clientMessageId = map['clientMessageId']?.toString();
    if (clientMessageId == null) return;
    _stallTimers.remove(clientMessageId)?.cancel();

    final index =
        messages.indexWhere((m) => m.clientMessageId == clientMessageId);
    if (index < 0) return;
    messages[index] = messages[index].copyWith(
      id: map['messageId']?.toString(),
      createdAt: DateTime.tryParse((map['createdAt'] ?? '').toString()),
      status: MessageStatus.sent,
    );
    _sortByCreatedAt();
  }

  void _onMessageNew(dynamic data) {
    final map = _asMap(data);
    if (map['threadId']?.toString() != threadId) return;
    final message = ChatMessage.fromJson(map);

    // Your own message comes back here too. Match on clientMessageId FIRST,
    // then id — otherwise every sent message is drawn twice.
    final clientMessageId = message.clientMessageId;
    if (clientMessageId != null) {
      final index =
          messages.indexWhere((m) => m.clientMessageId == clientMessageId);
      if (index >= 0) {
        _stallTimers.remove(clientMessageId)?.cancel();
        messages[index] = message;
        _sortByCreatedAt();
        return;
      }
    }
    if (messages.any((m) => m.id == message.id)) return;

    messages.add(message);
    _sortByCreatedAt();
    _restartIdleTimers();
    peerTyping.value = false;

    if (message.senderId != myUserId) _markReadUpToLatest();
  }

  // ── Read receipts ─────────────────────────────────────────────────

  /// Marks read up to the newest *server-backed* message. The counter is
  /// recounted rather than zeroed, so passing the id matters: omitting it
  /// marks everything read, which is wrong if something landed in the last
  /// few hundred milliseconds.
  Future<void> _markReadUpToLatest() async {
    ChatMessage? last;
    for (var i = messages.length - 1; i >= 0; i--) {
      final m = messages[i];
      if (!m.isPending && m.id.isNotEmpty && !m.id.startsWith('local:')) {
        last = m;
        break;
      }
    }
    if (last == null) return;
    _socket.emit('chat:message:read', {
      'threadId': threadId,
      'upToMessageId': last.id,
    });
    try {
      final unread = await _repo.markRead(threadId, upToMessageId: last.id);
      _inbox.clearUnread(threadId, unread);
    } catch (_) {
      // The socket twin already fired; a failed REST call is not worth a
      // visible error.
    }
  }

  void _onPeerRead(dynamic data) {
    final map = _asMap(data);
    if (map['threadId']?.toString() != threadId) return;
    final readerId = map['readerId']?.toString();
    if (readerId == myUserId) return;
    final upTo = map['upToMessageId']?.toString();
    if (upTo == null) return;
    final now = DateTime.now();
    for (var i = 0; i < messages.length; i++) {
      final m = messages[i];
      if (m.senderId == myUserId && m.readAt == null) {
        messages[i] = m.copyWith(readAt: now);
      }
      if (m.id == upTo) break;
    }
  }

  // ── Typing ────────────────────────────────────────────────────────

  void notifyTyping() {
    if (!canSend) return;
    _socket.emit('chat:typing', {'threadId': threadId, 'isTyping': true});
    _typingDebounce?.cancel();
    _typingDebounce = Timer(const Duration(seconds: 3), () {
      _socket.emit('chat:typing', {'threadId': threadId, 'isTyping': false});
    });
  }

  void _onTyping(dynamic data) {
    final map = _asMap(data);
    if (map['threadId']?.toString() != threadId) return;
    if (map['userId']?.toString() == myUserId) return;
    peerTyping.value = map['isTyping'] == true;
  }

  // ── Idle timeout ──────────────────────────────────────────────────

  void _restartIdleTimers() {
    idleWarning.value = false;
    _idleTimer?.cancel();
    _idleWarningTimer?.cancel();
    if (isFree || sessionState.value != ChatSessionState.live) return;

    final warnAfter = AppConfig.chatIdleTimeout - AppConfig.idleWarningLead;
    _idleWarningTimer = Timer(warnAfter, () => idleWarning.value = true);
    // The server owns the actual cut-off; this only clears our own warning if
    // `chat:session:ended` is somehow slow to arrive.
    _idleTimer = Timer(AppConfig.chatIdleTimeout, () {
      idleWarning.value = false;
    });
  }

  void _stopIdleTimers() {
    idleWarning.value = false;
    _idleTimer?.cancel();
    _idleWarningTimer?.cancel();
  }

  // ── Errors ────────────────────────────────────────────────────────

  void _onError(dynamic data) {
    final map = _asMap(data);
    final code = map['code']?.toString() ?? '';
    final message = map['message']?.toString() ?? 'Something went wrong.';

    switch (code) {
      case 'creator_unavailable':
        composerBlockedReason.value = 'Not available right now.';
        sessionState.value = ChatSessionState.none;
        break;
      case 'blocked':
        // Leave the thread. Don't explain.
        composerBlockedReason.value =
            'This conversation is no longer available.';
        sessionState.value = ChatSessionState.none;
        break;
      case 'subscription_required':
        needsSubscription.value = true;
        composerBlockedReason.value =
            'Subscribe to $peerName to start chatting.';
        sessionState.value = ChatSessionState.none;
        break;
      case 'insufficient_balance':
        needsTopUp.value = true;
        sessionState.value = ChatSessionState.none;
        error.value = 'Not enough coins to start a chat session.';
        break;
      case 'session_inactive':
        // Sending into a paid thread with no live session. Roll the pending
        // rows back to a retryable state rather than losing them.
        sessionState.value = ChatSessionState.ended;
        _markPendingStalled();
        error.value = 'Start a session to send this message.';
        break;
      case 'not_found':
        error.value = 'This conversation is no longer available.';
        break;
      case 'rate_limited':
        error.value = 'Slow down a moment.';
        break;
      default:
        error.value = message;
    }
  }

  void _markPendingStalled() {
    for (var i = 0; i < messages.length; i++) {
      if (messages[i].status == MessageStatus.sending) {
        messages[i] = messages[i].copyWith(status: MessageStatus.stalled);
      }
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────

  /// A per-message idempotency key. It is what makes a retry safe: the server
  /// stores it under a unique index and answers a repeat with the original
  /// message and `duplicate: true`.
  String _newClientMessageId() {
    final now = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
    final noise = _random.nextInt(1 << 32).toRadixString(36);
    return 'c-$now-$noise';
  }

  Map<String, dynamic> _asMap(dynamic data) => data is Map
      ? data.map((k, v) => MapEntry(k.toString(), v))
      : <String, dynamic>{};
}
