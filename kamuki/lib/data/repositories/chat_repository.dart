import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/chat_model.dart';
import '../models/paginated.dart';

/// REST half of chat: the inbox and the transcript. Everything live goes over
/// the socket — a chat screen that only listens to the socket has no history,
/// and one that only polls REST is not a chat.
class ChatRepository {
  ChatRepository(this._api);

  final ApiClient _api;

  /// `POST /api/chat/threads` — the thread, new or existing. Idempotent.
  ///
  /// This checks only that the creator is reachable (approved, not blocked).
  /// **It does not check the wallet** — reading your own conversation must
  /// keep working when you are out of credits. Affordability is decided when
  /// a session starts.
  Future<ChatThread> openThread(String creatorId) async {
    final json = await _api
        .post(ApiConstants.chatThreads, body: {'creatorId': creatorId});
    return ChatThread.fromJson(json);
  }

  /// `GET /api/chat/threads` — most recently active first.
  Future<Paginated<ChatThread>> inbox({String? cursor}) async {
    final json = await _api.get(ApiConstants.chatThreads,
        query: {'cursor': cursor, 'limit': AppConfig.pageSize});
    return Paginated.fromJson(json, 'threads', ChatThread.fromJson);
  }

  /// `GET /api/chat/threads/{id}/messages` — **newest first**. A chat screen
  /// loads the bottom of the transcript and pages backwards, which is why the
  /// order is descending; reverse it for display.
  Future<Paginated<ChatMessage>> messages(
    String threadId, {
    String? cursor,
    int limit = 30,
  }) async {
    final json = await _api.get(
      ApiConstants.chatMessages(threadId),
      query: {'cursor': cursor, 'limit': limit},
    );
    return Paginated.fromJson(json, 'messages', ChatMessage.fromJson);
  }

  /// `POST /api/chat/threads/{id}/read`.
  ///
  /// Always pass [upToMessageId] — the last message actually rendered. The
  /// counter is **recounted**, not zeroed, so a message that arrived while
  /// the user was reading stays unread. Omitting it marks everything read,
  /// which is wrong if anything landed in the last few hundred milliseconds.
  Future<int> markRead(String threadId, {required String upToMessageId}) async {
    final json = await _api.post(
      ApiConstants.chatRead(threadId),
      body: {'upToMessageId': upToMessageId},
    );
    return (json['unreadCount'] as num?)?.toInt() ?? 0;
  }

  /// `GET /api/chat/sessions/{id}` — one billed session, for a receipt.
  /// Visible to both participants.
  Future<ChatSessionInfo> session(String id) async {
    final json = await _api.get(ApiConstants.chatSession(id));
    return ChatSessionInfo.fromJson(json);
  }
}
