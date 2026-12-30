import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../data/models/media_model.dart';
import '../../data/repositories/media_repository.dart';
import '../network/api_exception.dart';
import '../network/media_uploader.dart';
import 'mime_types.dart';

/// Live state of one upload, for a progress bar.
class UploadProgress {
  const UploadProgress({
    required this.fraction,
    required this.label,
    this.done = false,
    this.error,
  });

  /// 0..1. Confirm is treated as the last 5%: a bar that hits 100% and then
  /// sits there while confirm runs reads as a hang.
  final double fraction;

  final String label;
  final bool done;
  final String? error;
}

/// Runs the four-step media pipeline end to end:
/// presign → PUT the raw bytes to S3 → confirm → hand back a `mediaId`.
///
/// The in-flight upload is persisted before the PUT starts, so an app that is
/// killed mid-upload can finish the job on relaunch. Without that, the case
/// that bites is: the bytes landed, the app died during confirm, and the
/// user's photo now exists in S3 but is invisible forever because nothing
/// ever flipped the row out of `pending`.
class UploadService {
  UploadService({
    required MediaRepository repository,
    MediaUploader? uploader,
  })  : _repo = repository,
        _uploader = uploader ?? MediaUploader();

  final MediaRepository _repo;
  final MediaUploader _uploader;

  static const String _pendingKey = 'media_pending_uploads';

  /// Uploads [file] and returns the confirmed `mediaId`.
  ///
  /// Throws [ApiException] with the server's own message on `400`/`413` —
  /// those carry the real type and size limits, which is why the app never
  /// hardcodes them.
  Future<String> upload({
    required File file,
    required String kind,
    int? width,
    int? height,
    double? durationSec,
    ValueChanged<UploadProgress>? onProgress,
  }) async {
    final mimeType = MimeTypes.forPath(file.path);
    final sizeBytes = await file.length();

    onProgress?.call(const UploadProgress(fraction: 0, label: 'Preparing…'));

    var ticket = await _repo.presign(
      kind: kind,
      mimeType: mimeType,
      sizeBytes: sizeBytes,
      width: width,
      height: height,
      durationSec: durationSec,
    );

    await _rememberPending(
      PendingUpload(
        mediaId: ticket.mediaId,
        uploadUrl: ticket.uploadUrl,
        expiresAt: ticket.expiresAt,
        localPath: file.path,
        kind: kind,
        headers: ticket.headers,
      ),
    );

    try {
      await _uploader.put(
        ticket: ticket,
        file: file,
        onProgress: (f) => onProgress?.call(
          UploadProgress(fraction: f * 0.95, label: 'Uploading…'),
        ),
      );
    } on UploadExpiredException {
      // The signature's clock ran out mid-upload. Presign again for the same
      // file and start over — retrying this URL can never succeed. The old
      // `pending` row is swept server-side.
      await _forgetPending(ticket.mediaId);
      ticket = await _repo.presign(
        kind: kind,
        mimeType: mimeType,
        sizeBytes: sizeBytes,
        width: width,
        height: height,
        durationSec: durationSec,
      );
      await _rememberPending(
        PendingUpload(
          mediaId: ticket.mediaId,
          uploadUrl: ticket.uploadUrl,
          expiresAt: ticket.expiresAt,
          localPath: file.path,
          kind: kind,
          headers: ticket.headers,
        ),
      );
      await _uploader.put(
        ticket: ticket,
        file: file,
        onProgress: (f) => onProgress?.call(
          UploadProgress(fraction: f * 0.95, label: 'Uploading…'),
        ),
      );
    }

    onProgress?.call(const UploadProgress(fraction: 0.95, label: 'Finishing…'));
    await _repo.confirm(ticket.mediaId);
    await _forgetPending(ticket.mediaId);
    onProgress?.call(
      const UploadProgress(fraction: 1, label: 'Done', done: true),
    );
    return ticket.mediaId;
  }

  /// Finishes anything left half-done by a previous run. Call it on launch.
  ///
  /// Three cases, and they want different handling: the URL is still valid
  /// (re-PUT), the URL expired (presign again for the same file), or the
  /// bytes already landed and only the confirm is missing (just confirm — it
  /// succeeds, because the object is there).
  Future<List<String>> resumePending() async {
    final pending = await _readPending();
    if (pending.isEmpty) return const [];

    final recovered = <String>[];
    for (final upload in pending) {
      try {
        final file = File(upload.localPath);
        if (!upload.bytesUploaded && !await file.exists()) {
          // The source is gone (a temp camera file, a cleared cache). There is
          // nothing left to upload, so stop tracking it.
          await _forgetPending(upload.mediaId);
          continue;
        }

        if (!upload.bytesUploaded) {
          if (upload.urlExpired) {
            await _forgetPending(upload.mediaId);
            continue; // the caller re-picks; a silent re-presign is worse
          }
          await _uploader.put(
            ticket: UploadTicket(
              mediaId: upload.mediaId,
              uploadUrl: upload.uploadUrl,
              headers: upload.headers,
              expiresIn: 0,
            ),
            file: file,
          );
        }

        await _repo.confirm(upload.mediaId);
        await _forgetPending(upload.mediaId);
        recovered.add(upload.mediaId);
      } catch (e) {
        if (kDebugMode) debugPrint('resume upload failed: $e');
      }
    }
    return recovered;
  }

  // ── Pending-upload persistence ────────────────────────────────────

  Future<List<PendingUpload>> _readPending() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getStringList(_pendingKey) ?? const [];
    return raw
        .map((e) {
          try {
            final decoded = jsonDecode(e);
            return decoded is Map<String, dynamic>
                ? PendingUpload.fromJson(decoded)
                : null;
          } catch (_) {
            return null;
          }
        })
        .whereType<PendingUpload>()
        .toList();
  }

  Future<void> _rememberPending(PendingUpload upload) async {
    final prefs = await SharedPreferences.getInstance();
    final existing = await _readPending()
      ..removeWhere((e) => e.mediaId == upload.mediaId);
    existing.add(upload);
    await prefs.setStringList(
      _pendingKey,
      existing.map((e) => jsonEncode(e.toJson())).toList(),
    );
  }

  Future<void> _forgetPending(String mediaId) async {
    final prefs = await SharedPreferences.getInstance();
    final existing = await _readPending()
      ..removeWhere((e) => e.mediaId == mediaId);
    await prefs.setStringList(
      _pendingKey,
      existing.map((e) => jsonEncode(e.toJson())).toList(),
    );
  }

  void dispose() => _uploader.dispose();
}
