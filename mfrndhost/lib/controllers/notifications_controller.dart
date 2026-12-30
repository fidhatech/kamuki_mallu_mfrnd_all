import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../data/models/notification_model.dart';
import '../data/repositories/notification_repository.dart';

/// Profile → Notifications: payments, withdrawals, coins, subscribers, posts
/// and missed calls, newest first. Also owns the unread badge on the Profile
/// row, which a push arriving in the foreground bumps ([refreshUnread]).
class NotificationsController extends GetxController {
  NotificationsController({required NotificationRepository repository})
      : _repo = repository;

  final NotificationRepository _repo;

  final RxList<AppNotification> items = <AppNotification>[].obs;
  final RxInt unread = 0.obs;
  final RxBool loading = false.obs;
  final RxBool loadingMore = false.obs;
  final RxnString error = RxnString();

  String? _cursor;
  bool _exhausted = false;

  Future<void> refreshList() async {
    loading.value = true;
    error.value = null;
    try {
      final res = await _repo.list();
      items.assignAll(res.page.items);
      unread.value = res.unread;
      _cursor = res.page.nextCursor;
      _exhausted = !res.page.hasMore;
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
      final res = await _repo.list(cursor: _cursor);
      final seen = items.map((n) => n.id).toSet();
      items.addAll(res.page.items.where((n) => !seen.contains(n.id)));
      unread.value = res.unread;
      _cursor = res.page.nextCursor;
      _exhausted = !res.page.hasMore;
    } on ApiException catch (_) {
      _exhausted = true;
    } finally {
      loadingMore.value = false;
    }
  }

  /// The badge only. Failures keep the last count — a badge is not worth an
  /// error.
  Future<void> refreshUnread() async {
    try {
      unread.value = await _repo.unreadCount();
    } catch (_) {}
  }

  /// Optimistic: the row reads as read at once; the server catches up.
  Future<void> markRead(AppNotification n) async {
    if (n.read) return;
    final i = items.indexWhere((e) => e.id == n.id);
    if (i >= 0) items[i] = n.copyWith(read: true);
    if (unread.value > 0) unread.value -= 1;
    try {
      unread.value = await _repo.markRead(n.id);
    } catch (_) {}
  }

  Future<void> markAllRead() async {
    if (unread.value == 0) return;
    items.assignAll(items.map((n) => n.copyWith(read: true)));
    unread.value = 0;
    try {
      await _repo.markAllRead();
    } catch (_) {
      await refreshUnread();
    }
  }

  /// Sign-out: nothing of the previous account may show.
  void clear() {
    items.clear();
    unread.value = 0;
    error.value = null;
    _cursor = null;
    _exhausted = false;
  }
}
