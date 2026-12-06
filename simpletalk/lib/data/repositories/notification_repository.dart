import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/notification_model.dart';
import '../models/paginated.dart';

/// REST behind Profile → Notifications.
class NotificationRepository {
  NotificationRepository(this._api);

  final ApiClient _api;

  /// `GET /api/notifications` — newest first, with the unread count.
  Future<({Paginated<AppNotification> page, int unread})> list(
      {String? cursor}) async {
    final json = await _api.get(
      ApiConstants.notifications,
      query: {'cursor': cursor, 'limit': AppConfig.pageSize},
    );
    return (
      page: Paginated.fromJson(json, 'notifications', AppNotification.fromJson),
      unread: (json['unreadCount'] as num?)?.toInt() ?? 0,
    );
  }

  Future<int> unreadCount() async {
    final json = await _api.get(ApiConstants.notificationsUnreadCount);
    return (json['unreadCount'] as num?)?.toInt() ?? 0;
  }

  /// Returns the new unread count.
  Future<int> markRead(String id) async {
    final json = await _api.post(ApiConstants.notificationRead(id));
    return (json['unreadCount'] as num?)?.toInt() ?? 0;
  }

  Future<void> markAllRead() => _api.post(ApiConstants.notificationsReadAll);
}
