import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../core/network/socket_service.dart';
import '../data/models/chat_model.dart';
import '../data/repositories/chat_repository.dart';
import '../data/repositories/media_repository.dart';

/// The conversation list.
///
/// REST loads it; the socket keeps it honest. A `chat:message:new` for a
/// thread that is not currently open bumps that row's preview and unread
/// count in place, which is why this controller stays alive for the whole
/// session rather than being created with the screen.
class ChatInboxController extends GetxController {
  ChatInboxController({
    required ChatRepository repository,
    required MediaRepository media,
    required SocketService socket,
  })  : _repo = repository,
        _media = media,
        _socket = socket;

  final ChatRepository _repo;
  final MediaRepository _media;
  final SocketService _socket;

  final RxList<ChatThread> threads = <ChatThread>[].obs;
  final RxBool loading = false.obs;
  final RxBool loadingMore = false.obs;
  final RxnString error = RxnString();

  /// Resolved avatar URLs, cached by media id. The inbox hands back a
  /// `profilePhotoId`, not a URL, because most inboxes render an avatar the
  /// client already has — and a presigned URL would be stale in 15 minutes.
  final RxMap<String, String> avatarUrls = <String, String>{}.obs;

  /// The thread currently open on screen, if any. Events for it are handled
  /// by [ChatThreadController]; the inbox only bumps the row.
  String? activeThreadId;

  String? _cursor;
  bool _exhausted = false;

  int get totalUnread =>
      threads.fold<int>(0, (sum, t) => sum + t.unreadCount);

  @override
  void onInit() {
    super.onInit();
    _socket.on('chat:message:new', _onMessage);
    _socket.on('chat:message:read', _onRead);
    // A reconnect means unread counts and previews have moved on without us.
    _socket.addConnectListener(refreshInbox);
  }

  @override
  void onClose() {
    _socket.off('chat:message:new', _onMessage);
    _socket.off('chat:message:read', _onRead);
    _socket.removeConnectListener(refreshInbox);
    super.onClose();
  }

  Future<void> refreshInbox() async {
    loading.value = true;
    error.value = null;
    try {
      final page = await _repo.inbox();
      threads.assignAll(page.items);
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
      _resolveAvatars(page.items);
    } on ApiException catch (e) {
      error.value = e.message;
    } finally {
      loading.value = false;
    }
  }

  Future<void> loadMore() async {
    if (_exhausted || loadingMore.value) return;
    loadingMore.value = true;
    try {
      final page = await _repo.inbox(cursor: _cursor);
      final seen = threads.map((t) => t.id).toSet();
      final fresh = page.items.where((t) => !seen.contains(t.id)).toList();
      threads.addAll(fresh);
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
      _resolveAvatars(fresh);
    } on ApiException catch (_) {
      _exhausted = true;
    } finally {
      loadingMore.value = false;
    }
  }

  /// Opens (or finds) the thread with a creator. Idempotent server-side, and
  /// deliberately does **not** start a billed session — a session that starts
  /// on screen-open charges someone for reading old messages.
  Future<ChatThread> openThreadWith(String creatorId) async {
    final thread = await _repo.openThread(creatorId);
    final index = threads.indexWhere((t) => t.id == thread.id);
    if (index >= 0) {
      threads[index] = thread.copyWith(
        unreadCount: threads[index].unreadCount,
        peerPhotoUrl: threads[index].peerPhotoUrl,
      );
    } else {
      threads.insert(0, thread);
      _resolveAvatars([thread]);
    }
    return thread;
  }

  /// Locally zero a row's unread badge once the thread screen has marked it
  /// read, so the inbox does not flash a stale count on the way back.
  void clearUnread(String threadId, int unreadCount) {
    final index = threads.indexWhere((t) => t.id == threadId);
    if (index < 0) return;
    threads[index] = threads[index].copyWith(unreadCount: unreadCount);
  }

  void _onMessage(dynamic data) {
    final map = _asMap(data);
    final message = ChatMessage.fromJson(map);
    final index = threads.indexWhere((t) => t.id == message.threadId);
    if (index < 0) {
      // A thread we have never seen — the creator side receiving a first
      // message. Re-read rather than inventing a row from one event.
      refreshInbox();
      return;
    }

    final existing = threads[index];
    final isOpen = activeThreadId == message.threadId;
    final bumped = existing.copyWith(
      lastMessageAt: message.createdAt ?? DateTime.now(),
      lastMessagePreview: _preview(message),
      unreadCount: isOpen ? existing.unreadCount : existing.unreadCount + 1,
    );

    threads
      ..removeAt(index)
      ..insert(0, bumped); // most recently active first
  }

  void _onRead(dynamic data) {
    final map = _asMap(data);
    final threadId = map['threadId']?.toString();
    if (threadId == null) return;
    final index = threads.indexWhere((t) => t.id == threadId);
    if (index < 0) return;
    threads[index] = threads[index].copyWith(unreadCount: 0);
  }

  String _preview(ChatMessage message) {
    switch (message.type) {
      case 'image':
        return 'Photo';
      case 'video':
        return 'Video';
      case 'system':
        return message.body ?? '';
      default:
        return message.body ?? '';
    }
  }

  /// Resolves avatar ids to presigned URLs, one per unseen id. Cached by id,
  /// never persisted — the URL is good for about fifteen minutes.
  Future<void> _resolveAvatars(List<ChatThread> list) async {
    for (final thread in list) {
      final id = thread.peerPhotoId;
      if (id == null || id.isEmpty || avatarUrls.containsKey(id)) continue;
      try {
        final ref = await _media.viewUrl(id);
        if (ref.url.isNotEmpty) avatarUrls[id] = ref.url;
      } catch (_) {
        // A missing avatar is a monogram, not an error.
      }
    }
  }

  Map<String, dynamic> _asMap(dynamic data) => data is Map
      ? data.map((k, v) => MapEntry(k.toString(), v))
      : <String, dynamic>{};
}
