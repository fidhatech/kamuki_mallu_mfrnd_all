import 'dart:io';

import 'package:get/get.dart';

import '../core/media/upload_service.dart';
import '../core/network/api_exception.dart';
import '../data/models/content_model.dart';
import '../data/models/media_model.dart';
import '../data/models/provider_profile_model.dart';
import '../data/repositories/content_repository.dart';
import 'provider_console_controller.dart';

/// A file the creator has picked but not yet published.
///
/// It exists from the moment the file is chosen, which is what lets the
/// composer show a thumbnail immediately and then fill in the upload's
/// progress against it. A failed upload **keeps its draft** rather than
/// vanishing: a thumbnail that disappears after a network blip looks like the
/// app lost the photo, when the right answer is "tap to try again".
class DraftMedia {
  DraftMedia({required this.file});

  final File file;

  /// Set once the upload is confirmed. A post can only reference confirmed
  /// media — an unconfirmed id is rejected everywhere it is used.
  String? mediaId;

  /// 0..1 while the bytes are going up. Stays at 0 for the presign, and the
  /// confirm step is the last 5% — see [UploadService].
  double progress = 0;

  bool uploading = false;

  /// The server's own message when the upload failed, or null.
  String? error;

  bool get ready => mediaId != null;
  bool get failed => error != null;
}

/// The creator's own catalogue, and the composer that adds to it.
///
/// A published post is **live immediately** — there is no review step to wait
/// through. Moderation is reactive: an admin can take a post down afterwards,
/// which hides it from users but leaves the creator seeing it in full. That is
/// why this list badges a taken-down post rather than dropping it, and why the
/// creator's grid can legitimately contain something no user can see.
class MyContentController extends GetxController {
  MyContentController({
    required ContentRepository content,
    required UploadService uploads,
    required ProviderConsoleController console,
  })  : _content = content,
        _uploads = uploads,
        _console = console;

  final ContentRepository _content;
  final UploadService _uploads;
  final ProviderConsoleController _console;

  final RxList<ContentPost> posts = <ContentPost>[].obs;
  final RxBool loading = false.obs;
  final RxBool publishing = false.obs;
  final RxnString error = RxnString();

  /// Files staged for the next post, with their upload progress.
  final RxList<DraftMedia> drafts = <DraftMedia>[].obs;
  final RxnInt previewIndex = RxnInt();

  String? _cursor;
  bool _exhausted = false;

  String? get _creatorId => _console.profile.value?.userId;

  bool get canPublish =>
      drafts.isNotEmpty && drafts.every((d) => d.ready) && !publishing.value;

  /// True while any staged file is still going up. The composer uses it to say
  /// why Publish is not available yet, instead of showing a dead button.
  bool get uploadingDrafts => drafts.any((d) => d.uploading);

  bool get hasFailedDrafts => drafts.any((d) => d.failed);

  bool get hasMore => !_exhausted;

  // The first fetch belongs in onReady, not onInit: onInit runs synchronously
  // inside the build phase, and the `loading = true` below it would mark a
  // listening Obx dirty mid-build — which Flutter refuses, leaving the screen
  // black. onReady is GetX's post-frame hook and exists for exactly this.
  @override
  void onReady() {
    super.onReady();
    if (_creatorId != null) {
      load();
      return;
    }
    // Now that this controller lives for the whole session — the Social tab
    // owns it rather than a pushed screen that could only exist after the
    // console had loaded — it can be created before the console's first read
    // has landed. The creator id this list is keyed on comes from that read,
    // so wait for it instead of silently returning an empty grid.
    once<ProviderProfile?>(_console.profile, (_) => load());
  }

  /// The next cursor page. Ignored while a page is already in flight or the
  /// list is exhausted, so a fast scroll can't fire it twice.
  Future<void> loadMore() async {
    if (loading.value || _exhausted) return;
    await load(more: true);
  }

  Future<void> load({bool more = false}) async {
    final creatorId = _creatorId;
    if (creatorId == null) return;
    if (more && _exhausted) return;
    if (!more) _exhausted = false;
    loading.value = true;
    error.value = null;
    try {
      final page = await _content.byCreator(
        creatorId,
        cursor: more ? _cursor : null,
      );
      if (more) {
        final seen = posts.map((p) => p.id).toSet();
        posts.addAll(page.items.where((p) => !seen.contains(p.id)));
      } else {
        posts.assignAll(page.items);
      }
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
    } on ApiException catch (e) {
      error.value = e.message;
    } finally {
      loading.value = false;
    }
  }

  // ── Composing ─────────────────────────────────────────────────────

  /// Stages every picked file **before** uploading any of them, so all the
  /// thumbnails appear the instant the picker closes, then uploads them one at
  /// a time. A post can carry 1–10 items.
  ///
  /// Staging first is the point: the bytes take seconds and the creator should
  /// be writing a caption during them, not watching an empty strip wondering
  /// whether the tap registered.
  Future<void> addDrafts(Iterable<File> files) async {
    final staged = <DraftMedia>[];
    for (final file in files) {
      if (drafts.length >= 10) {
        // The API's cap. Everything picked up to it is still staged.
        error.value = 'A post can hold up to 10 items.';
        break;
      }
      final draft = DraftMedia(file: file);
      drafts.add(draft);
      staged.add(draft);
    }
    for (final draft in staged) {
      await _upload(draft);
    }
  }

  /// Adds one file and starts uploading it straight away.
  Future<void> addDraft(File file) => addDrafts([file]);

  /// Retries a draft whose upload failed. The file is still on disk and still
  /// on screen, so this is one tap rather than a re-pick.
  Future<void> retryDraft(DraftMedia draft) async {
    if (!drafts.contains(draft) || draft.ready || draft.uploading) return;
    await _upload(draft);
  }

  /// Runs one draft's upload, reporting progress into the list so the composer
  /// can render it live. A failure is recorded **on the draft** — the strip
  /// shows which file needs another go, and `canPublish` stays false until it
  /// does.
  Future<void> _upload(DraftMedia draft) async {
    draft
      ..uploading = true
      ..error = null
      ..progress = 0;
    drafts.refresh();
    try {
      final mediaId = await _uploads.upload(
        file: draft.file,
        kind: MediaKind.content,
        onProgress: (p) {
          draft.progress = p.fraction;
          drafts.refresh();
        },
      );
      draft
        ..mediaId = mediaId
        ..progress = 1
        ..uploading = false;
    } on ApiException catch (e) {
      // The API's message carries the real type and size limits, which is why
      // we show it rather than a hardcoded number that would drift.
      draft
        ..uploading = false
        ..error = e.message;
      error.value = e.message;
    } catch (_) {
      draft
        ..uploading = false
        ..error = 'Upload failed. Tap to try again.';
      error.value = 'That file couldn\'t be uploaded.';
    } finally {
      drafts.refresh();
    }
  }

  void removeDraft(DraftMedia draft) {
    final index = drafts.indexOf(draft);
    if (index < 0) return;
    drafts.removeAt(index);
    // The teaser is stored as an index, so removing something before it would
    // silently re-point it at a different photo.
    final preview = previewIndex.value;
    if (preview == index) {
      previewIndex.value = null;
    } else if (preview != null && preview > index) {
      previewIndex.value = preview - 1;
    }
  }

  void clearDrafts() {
    drafts.clear();
    previewIndex.value = null;
  }

  /// Publishes. Returns null on success or a message to show.
  Future<String?> publish({
    String? caption,
    required PostVisibility visibility,
    int? priceCredits,
    bool timed = false,
    int? durationHours,
  }) async {
    if (!canPublish) {
      return hasFailedDrafts
          ? 'One of your files didn\'t upload. Tap it to try again, or remove it.'
          : 'Wait for the uploads to finish.';
    }
    publishing.value = true;
    try {
      final previewId = previewIndex.value == null
          ? null
          : drafts[previewIndex.value!].mediaId;
      final post = await _content.publish(
        mediaIds: drafts.map((d) => d.mediaId!).toList(),
        caption: caption,
        previewMediaId: previewId,
        visibility: visibility,
        priceCredits: priceCredits,
        unlockMode: visibility == PostVisibility.paid
            ? (timed ? 'timed' : 'permanent')
            : null,
        unlockDurationHours: timed ? durationHours : null,
      );
      posts.insert(0, post);
      clearDrafts();
      await _console.load();
      return null;
    } on ApiException catch (e) {
      return e.message;
    } finally {
      publishing.value = false;
    }
  }

  Future<String?> delete(String postId) async {
    try {
      await _content.remove(postId);
      posts.removeWhere((p) => p.id == postId);
      await _console.load();
      return null;
    } on ApiException catch (e) {
      return e.message;
    }
  }
}
