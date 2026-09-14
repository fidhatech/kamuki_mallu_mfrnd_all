import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/content_model.dart';
import '../models/media_model.dart';

/// The metadata half of the upload pipeline. The bytes themselves never pass
/// through the backend — see [MediaUploader] for the PUT.
class MediaRepository {
  MediaRepository(this._api);

  final ApiClient _api;

  /// Step 1. Validation happens before any URL is minted, so a rejected
  /// request creates no media row and there is nothing to clean up.
  ///
  /// `413` means over the size cap and `400` means the wrong MIME type —
  /// neither is retryable, and the API's own message carries the real limit,
  /// which is why the app never hardcodes one.
  Future<UploadTicket> presign({
    required String kind,
    required String mimeType,
    required int sizeBytes,
    int? width,
    int? height,
    double? durationSec,
  }) async {
    final json = await _api.post(ApiConstants.mediaUploadUrl, body: {
      'kind': kind,
      'mimeType': mimeType,
      'sizeBytes': sizeBytes,
      if (width != null) 'width': width,
      if (height != null) 'height': height,
      if (durationSec != null) 'durationSec': durationSec,
    });
    return UploadTicket.fromJson(json);
  }

  /// Step 3, and **not optional**. A media row that is never confirmed stays
  /// `pending` forever and every endpoint that accepts a `mediaId` rejects it
  /// with `400 media upload is not confirmed`.
  ///
  /// Idempotent — confirming twice is fine and does not re-check S3.
  Future<void> confirm(String mediaId) =>
      _api.post(ApiConstants.mediaConfirm(mediaId));

  /// A short-lived presigned GET.
  ///
  /// Rarely needed directly: content and chat responses already embed
  /// resolved URLs for media you are entitled to see, so a feed of 20 posts
  /// is one request rather than 21. Use it for a creator's own uploads, or to
  /// refresh a URL that aged out mid-session.
  ///
  /// `404` covers deleted, unconfirmed **and expired** — for a chat
  /// attachment that means "this photo has expired", which is a normal render
  /// state, not an error.
  Future<MediaRef> viewUrl(String mediaId) async {
    final json = await _api.get(ApiConstants.mediaViewUrl(mediaId));
    return MediaRef.fromJson(json);
  }
}
