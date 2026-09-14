import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';

/// REST that backs the calling feature. Today that is only TURN/STUN
/// credentials — the creator directory moved to `GET /api/creators`
/// (see [CreatorRepository]), and the signaling itself is socket-driven.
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
}
