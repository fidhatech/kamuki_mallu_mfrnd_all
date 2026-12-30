/// A normalised error thrown by [ApiClient] so the UI never has to inspect raw
/// HTTP responses. [message] is always safe to show to the user.
class ApiException implements Exception {
  const ApiException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;

  /// True when the failure was a lost connection / timeout rather than a
  /// server-returned status code.
  bool get isNetwork => statusCode == null;

  @override
  String toString() => 'ApiException($statusCode): $message';
}
