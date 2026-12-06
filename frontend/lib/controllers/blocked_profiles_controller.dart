import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../data/repositories/creator_repository.dart';

/// "Blocked profiles" — the accounts the signed-in user has blocked, and the
/// one place they can be unblocked again.
///
/// Only blocks the caller created are listed; the server never reveals who has
/// blocked *you*.
class BlockedProfilesController extends GetxController {
  BlockedProfilesController({required CreatorRepository repository})
      : _repo = repository;

  final CreatorRepository _repo;

  final RxList<Map<String, dynamic>> blocks = <Map<String, dynamic>>[].obs;
  final RxBool loading = false.obs;
  final RxBool loadingMore = false.obs;
  final RxnString error = RxnString();

  /// Block ids with an unblock request in flight, so the row can show progress.
  final RxSet<String> unblocking = <String>{}.obs;

  String? _cursor;
  bool _exhausted = false;

  // onReady, not onInit — see SubscriptionsController for why.
  @override
  void onReady() {
    super.onReady();
    load();
  }

  Future<void> load() async {
    loading.value = true;
    error.value = null;
    try {
      final page = await _repo.myBlocks();
      blocks.assignAll(page.items);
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
      final page = await _repo.myBlocks(cursor: _cursor);
      final seen = blocks.map((b) => b['id']).toSet();
      blocks.addAll(page.items.where((b) => !seen.contains(b['id'])));
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
    } on ApiException catch (_) {
      _exhausted = true;
    } finally {
      loadingMore.value = false;
    }
  }

  /// Returns an error message, or null on success.
  Future<String?> unblock(String blockId) async {
    unblocking.add(blockId);
    try {
      await _repo.unblock(blockId);
      blocks.removeWhere((b) => b['id'] == blockId);
      return null;
    } on ApiException catch (e) {
      // Already gone (unblocked on another device) — the intent is satisfied.
      if (e.statusCode == 404) {
        blocks.removeWhere((b) => b['id'] == blockId);
        return null;
      }
      return e.message;
    } finally {
      unblocking.remove(blockId);
    }
  }
}
