import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../constants/api_constants.dart';
import '../constants/app_branding.dart';
import 'api_exception.dart';
import 'api_logger.dart';

/// A single, thin wrapper around [http] used by every repository in the app.
///
/// It owns URL building, JSON encoding/decoding, bearer-token injection, and
/// error normalisation so callers only deal with plain maps and
/// [ApiException]. Prefer using one shared instance (see the DI setup in
/// `main.dart`).
class ApiClient {
  ApiClient({http.Client? httpClient}) : _http = httpClient ?? http.Client();

  final http.Client _http;

  /// Bearer token attached to every authenticated request. Set after sign-in.
  String? _authToken;
  void setAuthToken(String? token) => _authToken = token;

  /// Called when an *authenticated* request comes back `401`. There is no
  /// refresh token in this phase, so there is nothing to retry with: the only
  /// correct response anywhere in the app is to wipe the token and bounce to
  /// sign-in. [AuthController] installs the handler.
  ///
  /// Unauthenticated calls are exempt — a `401` from `/otp/verify` means the
  /// user mistyped a digit, not that a session died.
  void Function()? onUnauthorized;

  Future<Map<String, dynamic>> get(
    String path, {
    Map<String, dynamic>? query,
  }) async =>
      (await _send('GET', path, query: query)).data;

  Future<Map<String, dynamic>> post(
    String path, {
    Map<String, dynamic>? body,
    Map<String, dynamic>? query,
  }) async =>
      (await _send('POST', path, body: body, query: query)).data;

  Future<Map<String, dynamic>> patch(
    String path, {
    Map<String, dynamic>? body,
  }) async =>
      (await _send('PATCH', path, body: body)).data;

  Future<Map<String, dynamic>> delete(String path) async =>
      (await _send('DELETE', path)).data;

  /// A `POST` whose status code the caller needs as well as the body.
  Future<ApiResponse> postDetailed(
    String path, {
    Map<String, dynamic>? body,
  }) =>
      _send('POST', path, body: body);

  /// The single request path. All verbs funnel through here so retries,
  /// logging or headers can be tweaked in one place.
  Future<ApiResponse> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, dynamic>? query,
  }) async {
    final uri = _uri(path, query);
    final headers = <String, String>{
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'X-App': AppBranding.clientAppId,
      if (_authToken != null) 'Authorization': 'Bearer $_authToken',
    };

    // Log every outgoing call (method, url, headers, body) in one place.
    ApiLogger.request(method, uri.toString(), headers, body);

    try {
      final request = http.Request(method, uri)..headers.addAll(headers);
      if (body != null) request.body = jsonEncode(body);

      final streamed = await _http.send(request).timeout(ApiConstants.timeout);
      final response = await http.Response.fromStream(streamed);

      // Log every response (status + body) before we decode/throw.
      ApiLogger.response(
        response.statusCode,
        method,
        uri.toString(),
        response.body,
      );
      return _decode(response);
    } on TimeoutException catch (e) {
      ApiLogger.error(method, uri.toString(), e);
      throw const ApiException(
        'The server took too long to respond. Please try again.',
      );
    } on ApiException {
      rethrow;
    } catch (e) {
      ApiLogger.error(method, uri.toString(), e);
      throw const ApiException(
        'Couldn\'t reach the server. Check your connection and try again.',
      );
    }
  }

  /// Builds the request URL, dropping any query entry whose value is null so
  /// callers can pass optional filters straight through without pre-filtering.
  /// Cursor pagination in particular reads better as
  /// `{'cursor': cursor, 'limit': 20}` with a null cursor on the first page.
  Uri _uri(String path, Map<String, dynamic>? query) {
    final base = Uri.parse('${ApiConstants.baseUrl}$path');
    if (query == null || query.isEmpty) return base;
    final params = <String, String>{};
    query.forEach((key, value) {
      if (value == null) return;
      params[key] = value.toString();
    });
    if (params.isEmpty) return base;
    return base.replace(queryParameters: {...base.queryParameters, ...params});
  }

  /// Turns an HTTP response into a map, or throws [ApiException] with the
  /// backend's `{ error: { message } }` text for any non-2xx status.
  ApiResponse _decode(http.Response response) {
    final status = response.statusCode;
    final Map<String, dynamic> json =
        response.body.isEmpty ? const {} : _safeJson(response.body);

    if (status >= 200 && status < 300) return ApiResponse(status, json);

    if (status == 401 && _authToken != null) onUnauthorized?.call();

    final message = _extractError(json) ?? 'Something went wrong ($status).';
    throw ApiException(message, statusCode: status);
  }

  Map<String, dynamic> _safeJson(String source) {
    try {
      final decoded = jsonDecode(source);
      return decoded is Map<String, dynamic> ? decoded : {'data': decoded};
    } catch (_) {
      return const {};
    }
  }

  /// Backend error bodies look like `{ "error": { "message": "..." } }`.
  String? _extractError(Map<String, dynamic> json) {
    final error = json['error'];
    if (error is Map && error['message'] is String) {
      return error['message'] as String;
    }
    if (json['message'] is String) return json['message'] as String;
    return null;
  }

  void dispose() => _http.close();
}

/// A response that still carries its status code. Almost every caller wants
/// only the decoded body, but a few endpoints make the status itself
/// meaningful — `POST /api/content/{id}/unlock` answers `201` for "you just
/// paid" and `200` for "you already owned this", and only the first deserves
/// a receipt.
class ApiResponse {
  const ApiResponse(this.statusCode, this.data);

  final int statusCode;
  final Map<String, dynamic> data;
}
