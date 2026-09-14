import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../data/models/subscription_model.dart';
import '../data/repositories/subscription_repository.dart';
import 'wallet_controller.dart';

/// "My subscriptions" — the list of creators whose exclusive content the user
/// pays weekly for.
///
/// Every badge, button and lock on this screen reads [SubscriptionModel.active],
/// never `status`. A cancelled subscription is still active until the paid
/// week runs out, and an "active" row can already have expired if the nightly
/// tidy-up has not relabelled it.
class SubscriptionsController extends GetxController {
  SubscriptionsController({
    required SubscriptionRepository repository,
    required WalletController wallet,
  })  : _repo = repository,
        _wallet = wallet;

  final SubscriptionRepository _repo;
  final WalletController _wallet;

  final RxList<SubscriptionModel> subscriptions = <SubscriptionModel>[].obs;
  final RxBool loading = false.obs;
  final RxBool loadingMore = false.obs;
  final RxnString error = RxnString();

  /// Restricts the list to subscriptions that currently grant access.
  final RxBool activeOnly = false.obs;

  String? _cursor;
  bool _exhausted = false;

  List<SubscriptionModel> get active =>
      subscriptions.where((s) => s.active).toList();

  /// Cancelled but still inside the paid week — the group most worth calling
  /// out, because it is the one users think they have already lost.
  List<SubscriptionModel> get endingSoon =>
      subscriptions.where((s) => s.inGracePeriod).toList();

  // The first fetch belongs in onReady, not onInit: onInit runs synchronously
  // inside the build phase, and the `loading = true` below it would mark a
  // listening Obx dirty mid-build — which Flutter refuses, leaving the screen
  // black. onReady is GetX's post-frame hook and exists for exactly this.
  @override
  void onReady() {
    super.onReady();
    load();
  }

  Future<void> load() async {
    loading.value = true;
    error.value = null;
    try {
      final page = await _repo.mine(activeOnly: activeOnly.value);
      subscriptions.assignAll(page.items);
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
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
      final page =
          await _repo.mine(activeOnly: activeOnly.value, cursor: _cursor);
      final seen = subscriptions.map((s) => s.id).toSet();
      subscriptions.addAll(page.items.where((s) => !seen.contains(s.id)));
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
    } on ApiException catch (_) {
      _exhausted = true;
    } finally {
      loadingMore.value = false;
    }
  }

  void toggleActiveOnly(bool value) {
    activeOnly.value = value;
    load();
  }

  /// Cancelling keeps access until `expiresAt`. There is no refund and no
  /// immediate cut-off, and the confirmation dialog says so — users cancel
  /// expecting one or the other, and neither happens.
  Future<String?> cancel(SubscriptionModel subscription) async {
    try {
      final updated = await _repo.cancel(subscription.id);
      _replace(updated);
      return null;
    } on ApiException catch (e) {
      if (e.statusCode == 409) {
        await load(); // already ended — the screen was stale
        return null;
      }
      return e.message;
    }
  }

  /// Renewing charges **today's** price, not the original snapshot. Renewing
  /// early extends from the current expiry, so nothing paid for is lost.
  Future<String?> renew(SubscriptionModel subscription) async {
    try {
      final updated = await _repo.renew(subscription.id);
      _replace(updated);
      await _wallet.load();
      return null;
    } on ApiException catch (e) {
      return e.message;
    }
  }

  void _replace(SubscriptionModel updated) {
    final index = subscriptions.indexWhere((s) => s.id == updated.id);
    if (index >= 0) {
      subscriptions[index] = updated;
    } else {
      subscriptions.insert(0, updated);
    }
  }
}
