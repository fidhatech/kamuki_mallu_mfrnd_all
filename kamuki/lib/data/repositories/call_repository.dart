import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/call_history_model.dart';
import '../models/paginated.dart';

/// REST that backs the calling feature. TURN/STUN credentials and call
/// history — the creator directory moved to `GET /api/creators`
/// (see [CreatorRepository]), and live signaling itself is socket-driven.
class CallRepository {
  CallRepository(this._api);

  final ApiClient _api;

  /// `GET /api/turn-credentials` — ICE servers to pass straight into an
  /// `RTCPeerConnection`. Fetch fresh per call.
  Future<List<Map<String, dynamic>>> getIceServers() async {
    final json = await _api.get(ApiConstants.turnCredentials);
    final servers = (json['iceServers'] as List?) ?? const [];
    return servers
        .whereType<Map>()
        .map((e) => e.map((k, v) => MapEntry(k.toString(), v)))
        .toList();
  }

  /// `GET /api/calls` — most recent first. Works for both sides: a user gets
  /// calls they placed, a creator gets calls they received, with no `role`
  /// parameter needed since an account is unambiguously one or the other.
  Future<Paginated<CallHistoryEntry>> history({String? cursor}) async {
    final json = await _api.get(
      ApiConstants.calls,
      query: {'cursor': cursor, 'limit': AppConfig.pageSize},
    );
    return Paginated.fromJson(json, 'calls', CallHistoryEntry.fromJson);
  }

  /// `GET /api/calls/{id}` — one call, for a receipt. Visible to both
  /// participants.
  Future<CallHistoryEntry> call(String id) async {
    final json = await _api.get(ApiConstants.call(id));
    return CallHistoryEntry.fromJson(json);
  }
}
