import 'dart:io';

/// Maps a file path to the MIME type the presign endpoint expects.
///
/// The server owns the real allowlist and the size caps, and it answers `400`
/// for a type it does not accept and `413` for a file that is too big — those
/// answers are the source of truth. This map exists only so the app can send
/// a correct `mimeType` in the first place and filter its own picker, never
/// to second-guess the server's limits.
class MimeTypes {
  MimeTypes._();

  static const Map<String, String> _byExtension = {
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'png': 'image/png',
    'webp': 'image/webp',
    'heic': 'image/heic',
    'heif': 'image/heic',
    'mp4': 'video/mp4',
    'mov': 'video/quicktime',
    'webm': 'video/webm',
    'mp3': 'audio/mpeg',
    'm4a': 'audio/mp4',
    'aac': 'audio/aac',
    'wav': 'audio/wav',
    'ogg': 'audio/ogg',
  };

  /// Best-effort type for [path]. Falls back to `application/octet-stream`,
  /// which the server will reject cleanly rather than the app guessing wrong
  /// and corrupting the object.
  static String forPath(String path) {
    final dot = path.lastIndexOf('.');
    if (dot < 0 || dot == path.length - 1) return 'application/octet-stream';
    final ext = path.substring(dot + 1).toLowerCase();
    return _byExtension[ext] ?? 'application/octet-stream';
  }

  static bool isVideo(String mimeType) => mimeType.startsWith('video/');
  static bool isImage(String mimeType) => mimeType.startsWith('image/');
  static bool isAudio(String mimeType) => mimeType.startsWith('audio/');

  /// A human size, used only in error copy — never as a limit.
  static String humanSize(int bytes) {
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(0)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  static Future<int> sizeOf(File file) => file.length();
}
