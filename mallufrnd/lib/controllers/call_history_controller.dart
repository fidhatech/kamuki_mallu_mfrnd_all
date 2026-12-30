import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../data/models/call_history_model.dart';
import '../data/repositories/call_repository.dart';
import '../data/repositories/media_repository.dart';

/// The call log. REST-only — unlike chat there is no live socket event for
/// "a call was added to your history", because a call only finishes existing
/// once [CallController] has already torn it down; the next open of this
/// screen (or a pull-to-refresh) is what picks it up.
class CallHistoryController extends GetxController {
  CallHistoryController({
    required CallRepository repository,
    required MediaRepository media,
  })  : _repo = repository,
        _media = media;

  final CallRepository _repo;
  final MediaRepository _media;

  final RxList<CallHistoryEntry> calls = <CallHistoryEntry>[].obs;
  final RxBool loading = false.obs;
  final RxBool loadingMore = false.obs;
  final RxnString error = RxnString();

  /// Resolved avatar URLs, cached by media id — same reasoning as
  /// [ChatInboxController.avatarUrls]: a presigned URL is stale in minutes,
  /// so it is resolved locally rather than trusted off the wire.
  final RxMap<String, String> avatarUrls = <String, String>{}.obs;

  String? _cursor;
  bool _exhausted = false;

  Future<void> refreshHistory() async {
    loading.value = true;
    error.value = null;
    try {
      final page = await _repo.history();
      calls.assignAll(page.items);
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
      final page = await _repo.history(cursor: _cursor);
      final seen = calls.map((c) => c.id).toSet();
      final fresh = page.items.where((c) => !seen.contains(c.id)).toList();
      calls.addAll(fresh);
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
      _resolveAvatars(fresh);
    } on ApiException catch (_) {
      _exhausted = true;
    } finally {
      loadingMore.value = false;
    }
  }

  Future<void> _resolveAvatars(List<CallHistoryEntry> list) async {
    for (final entry in list) {
      final id = entry.peerPhotoId;
      if (id == null || id.isEmpty || avatarUrls.containsKey(id)) continue;
      try {
        final ref = await _media.viewUrl(id);
        if (ref.url.isNotEmpty) avatarUrls[id] = ref.url;
      } catch (_) {
        // A missing avatar is a monogram, not an error.
      }
    }
  }
}
