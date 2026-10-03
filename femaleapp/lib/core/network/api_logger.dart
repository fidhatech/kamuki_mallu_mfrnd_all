import 'dart:convert';

import 'package:flutter/foundation.dart';

/// Pretty, consistent logging for every network call. Enabled only in debug
/// builds so nothing leaks into release logs. The [ApiClient] calls these
/// hooks so logging lives in exactly one place.
class ApiLogger {
  ApiLogger._();

  static const _encoder = JsonEncoder.withIndent('  ');

  /// Logged just before a request leaves the app.
  static void request(
    String method,
    String url,
    Map<String, String> headers,
    Object? body,
  ) {
    if (!kDebugMode) return;
    debugPrint('┌── ➜ REQUEST  $method  $url');
    debugPrint('│ headers: ${_pretty(_maskHeaders(headers))}');
    if (body != null) debugPrint('│ body: ${_pretty(body)}');
    debugPrint('└────────────────────────────');
  }

  /// Logged after a response is received (any status code).
  static void response(int status, String method, String url, Object? body) {
    if (!kDebugMode) return;
    final marker = status >= 200 && status < 300 ? '✔' : '✖';
    debugPrint('┌── ⬅ RESPONSE $marker $status  $method  $url');
    if (body != null) debugPrint('│ body: ${_pretty(body)}');
    debugPrint('└────────────────────────────');
  }

  /// Logged when the request never completes (timeout / no connection).
  static void error(String method, String url, Object error) {
    if (!kDebugMode) return;
    debugPrint('┌── ⚠ FAILED   $method  $url');
    debugPrint('│ $error');
    debugPrint('└────────────────────────────');
  }

  /// Never print the bearer token in full.
  static Map<String, String> _maskHeaders(Map<String, String> headers) {
    final masked = Map<String, String>.from(headers);
    final auth = masked['Authorization'];
    if (auth != null && auth.length > 20) {
      masked['Authorization'] = '${auth.substring(0, 16)}…';
    }
    return masked;
  }

  /// Fields that must never reach a log line, a crash report or an analytics
  /// breadcrumb. A one-time code in a third-party log is a live credential.
  static const _redactedKeys = <String>{
    'code',
    'otp',
    'token',
    'signupToken',
    'password',
  };

  /// Accepts a raw JSON string or an object; returns an indented string with
  /// every sensitive value replaced.
  static String _pretty(Object value) {
    try {
      final decoded = value is String ? jsonDecode(value) : value;
      return _encoder.convert(_redact(decoded));
    } catch (_) {
      return value.toString();
    }
  }

  /// Walks a decoded JSON tree replacing anything in [_redactedKeys].
  static Object? _redact(Object? node) {
    if (node is Map) {
      return {
        for (final entry in node.entries)
          entry.key.toString(): _redactedKeys.contains(entry.key.toString())
              ? '***'
              : _redact(entry.value),
      };
    }
    if (node is List) return node.map(_redact).toList();
    return node;
  }
}
