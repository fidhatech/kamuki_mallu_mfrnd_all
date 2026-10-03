/// What `POST /api/media/upload-url` hands back. The bytes go straight from
/// the device to S3 — they never pass through the backend, and there is no
/// multipart endpoint to POST a file to.
class UploadTicket {
  const UploadTicket({
    required this.mediaId,
    required this.uploadUrl,
    required this.headers,
    required this.expiresIn,
    this.s3Key,
  });

  final String mediaId;
  final String uploadUrl;

  /// **Send these verbatim on the PUT.** The `Content-Type` is part of what
  /// was signed; a PUT with a different one — or with none — fails the
  /// signature check and S3 answers `403 SignatureDoesNotMatch`. This is the
  /// single most common way the integration breaks.
  final Map<String, String> headers;

  /// Seconds the presigned URL stays valid (900 by default).
  final int expiresIn;

  final String? s3Key;

  DateTime get expiresAt =>
      DateTime.now().add(Duration(seconds: expiresIn));

  factory UploadTicket.fromJson(Map<String, dynamic> json) => UploadTicket(
        mediaId: (json['mediaId'] ?? '').toString(),
        uploadUrl: (json['uploadUrl'] ?? '').toString(),
        headers: ((json['headers'] as Map?) ?? const {})
            .map((k, v) => MapEntry(k.toString(), v.toString())),
        expiresIn: (json['expiresIn'] as num?)?.toInt() ?? 900,
        s3Key: json['s3Key']?.toString(),
      );
}

/// The five upload kinds. Each has its own MIME allowlist, size cap and
/// moderation behaviour server-side — the app never hardcodes the limits,
/// it lets the `413`/`400` be the source of truth.
class MediaKind {
  MediaKind._();

  static const String profilePhoto = 'profile_photo';
  static const String coverPhoto = 'cover_photo';
  static const String content = 'content';
  static const String chatAttachment = 'chat_attachment';
  static const String voiceSample = 'voice_sample';
}

/// An in-flight upload, persisted so it survives the app being killed.
///
/// The case that bites without this: the PUT completed, the app died during
/// confirm, and the user's photo now exists in S3 but is invisible forever
/// because nothing ever flipped the row from `pending` to `uploaded`.
class PendingUpload {
  const PendingUpload({
    required this.mediaId,
    required this.uploadUrl,
    required this.expiresAt,
    required this.localPath,
    required this.kind,
    required this.headers,
    this.bytesUploaded = false,
  });

  final String mediaId;
  final String uploadUrl;
  final DateTime expiresAt;
  final String localPath;
  final String kind;
  final Map<String, String> headers;

  /// True once the PUT returned 2xx. On relaunch, an upload in this state
  /// needs only `confirm` — the object is already there.
  final bool bytesUploaded;

  bool get urlExpired => DateTime.now().isAfter(expiresAt);

  PendingUpload copyWith({bool? bytesUploaded}) => PendingUpload(
        mediaId: mediaId,
        uploadUrl: uploadUrl,
        expiresAt: expiresAt,
        localPath: localPath,
        kind: kind,
        headers: headers,
        bytesUploaded: bytesUploaded ?? this.bytesUploaded,
      );

  Map<String, dynamic> toJson() => {
        'mediaId': mediaId,
        'uploadUrl': uploadUrl,
        'expiresAt': expiresAt.toIso8601String(),
        'localPath': localPath,
        'kind': kind,
        'headers': headers,
        'bytesUploaded': bytesUploaded,
      };

  factory PendingUpload.fromJson(Map<String, dynamic> json) => PendingUpload(
        mediaId: (json['mediaId'] ?? '').toString(),
        uploadUrl: (json['uploadUrl'] ?? '').toString(),
        expiresAt: DateTime.tryParse((json['expiresAt'] ?? '').toString()) ??
            DateTime.now(),
        localPath: (json['localPath'] ?? '').toString(),
        kind: (json['kind'] ?? '').toString(),
        headers: ((json['headers'] as Map?) ?? const {})
            .map((k, v) => MapEntry(k.toString(), v.toString())),
        bytesUploaded: json['bytesUploaded'] == true,
      );
}
