import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../data/models/media_model.dart';
import '../constants/api_constants.dart';
import 'api_exception.dart';

/// Performs the S3 half of an upload: the raw `PUT` and its retry policy.
///
/// Two rules decide everything here:
///
/// * **The body is the file.** Not `FormData`, not multipart — a multipart
///   envelope gets stored as the object and the image is then permanently
///   corrupt in a way that only shows up when someone tries to view it.
/// * **The returned headers go on verbatim.** `Content-Type` is part of what
///   was signed; changing or dropping it fails the signature check.
class MediaUploader {
  MediaUploader({http.Client? httpClient})
      : _http = httpClient ?? http.Client();

  final http.Client _http;

  /// Attempts against the *same* presigned URL before re-presigning. S3
  /// overwrites cleanly, so retrying the same URL is correct and re-presigning
  /// early would orphan the first media row.
  static const List<Duration> _backoff = [
    Duration(seconds: 1),
    Duration(seconds: 4),
  ];

  /// Uploads [file] to [ticket]'s presigned URL, reporting 0..1 progress.
  ///
  /// Returns normally on success. Throws [UploadExpiredException] when S3
  /// says the URL aged out mid-upload — the caller must presign again and
  /// start over rather than retrying this URL. Any other failure after the
  /// retries is an [ApiException].
  Future<void> put({
    required UploadTicket ticket,
    required File file,
    ValueChanged<double>? onProgress,
  }) async {
    final total = await file.length();
    Object? lastError;

    for (var attempt = 0; attempt <= _backoff.length; attempt++) {
      try {
        await _putOnce(
          url: ticket.uploadUrl,
          headers: ticket.headers,
          file: file,
          total: total,
          onProgress: onProgress,
        );
        return;
      } on UploadExpiredException {
        // Not retryable against this URL — the signature's clock ran out.
        rethrow;
      } catch (e) {
        lastError = e;
        if (attempt < _backoff.length) {
          await Future<void>.delayed(_backoff[attempt]);
          onProgress?.call(0);
        }
      }
    }

    throw ApiException(
      'Upload failed. Check your connection and try again.\n$lastError',
    );
  }

  Future<void> _putOnce({
    required String url,
    required Map<String, String> headers,
    required File file,
    required int total,
    ValueChanged<double>? onProgress,
  }) async {
    var sent = 0;
    final stream = file.openRead().transform<List<int>>(
      StreamTransformer.fromHandlers(
        handleData: (chunk, sink) {
          sent += chunk.length;
          if (total > 0) onProgress?.call((sent / total).clamp(0, 1));
          sink.add(chunk);
        },
      ),
    );

    final request = http.StreamedRequest('PUT', Uri.parse(url))
      ..headers.addAll(headers)
      ..contentLength = total;

    // Pump the file into the request body as it is read.
    //
    // This must be `sink.addStream`, not a manual `stream.listen(sink.add,
    // onDone: sink.close, ...)`. `StreamedRequest.sink` is backed by a
    // `StreamController(sync: true)` that has no listener yet at this point
    // (the http client only subscribes once `send()` below reaches the
    // point of writing the request body). A synchronous controller reliably
    // buffers `add()`s made before it has a listener, but a `close()` made
    // the same way is silently dropped — the buffered bytes still arrive
    // once a listener attaches, but the done event never does. The request
    // body then never formally ends, so the server holds the connection
    // open forever waiting for more (even after it already has every byte
    // and, for S3, has durably written the object) and `_http.send` below
    // never resolves. `addStream` does not have this race.
    unawaited(
      request.sink
          .addStream(stream)
          .whenComplete(request.sink.close)
          .catchError((_) {}),
    );

    http.StreamedResponse response;
    try {
      response = await _http.send(request).timeout(ApiConstants.uploadTimeout);
    } on TimeoutException {
      // The bytes may well have already landed — S3 can finish writing the
      // object and still lose the response on the way back over a bad
      // connection. That is exactly what the retry-against-the-same-URL
      // policy in `put` is for: S3 overwrites cleanly, so retrying (or the
      // next attempt's `confirm`) resolves it either way. The one thing this
      // must never do is wait forever with the caller stuck on "Uploading…"
      // and nothing to show for it.
      throw const ApiException(
        'The upload is taking too long. Check your connection and try again.',
      );
    }
    final body = await response.stream.bytesToString();

    if (response.statusCode >= 200 && response.statusCode < 300) return;

    // coturn-style expiry: S3 answers 403 with "Request has expired".
    if (response.statusCode == 403 && body.contains('Request has expired')) {
      throw const UploadExpiredException();
    }
    if (kDebugMode) {
      debugPrint('S3 PUT ${response.statusCode}: $body');
    }
    throw ApiException('Upload rejected by storage (${response.statusCode}).');
  }

  void dispose() => _http.close();
}

/// The presigned URL aged out mid-upload. Presign again for the same file and
/// start over; the old `pending` row is swept server-side.
class UploadExpiredException implements Exception {
  const UploadExpiredException();

  @override
  String toString() => 'The upload link expired.';
}
