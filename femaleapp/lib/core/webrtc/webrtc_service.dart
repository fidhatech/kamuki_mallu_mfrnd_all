import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

/// Wraps a single [RTCPeerConnection] plus local/remote media for one call.
///
/// The CallController drives it: create the connection, attach local media,
/// then feed it the SDP/ICE that arrive over the socket. This class knows
/// nothing about signaling transport — it just surfaces the SDP/ICE it
/// generates via callbacks so the controller can relay them.
class WebRTCService {
  RTCPeerConnection? _pc;

  final RTCVideoRenderer localRenderer = RTCVideoRenderer();
  final RTCVideoRenderer remoteRenderer = RTCVideoRenderer();

  MediaStream? _localStream;

  /// Emitted for each locally-gathered ICE candidate → relay as
  /// `call:ice-candidate`.
  void Function(RTCIceCandidate candidate)? onIceCandidate;

  /// Fired when the remote stream first arrives (attach/refresh UI).
  VoidCallback? onRemoteStream;

  bool _micEnabled = true;
  bool _camEnabled = true;
  bool get micEnabled => _micEnabled;
  bool get camEnabled => _camEnabled;

  Future<void> initRenderers() async {
    await localRenderer.initialize();
    await remoteRenderer.initialize();
  }

  /// Build the peer connection with the ICE servers from
  /// `GET /api/turn-credentials` and grab local media for the call type.
  Future<void> setup({
    required List<Map<String, dynamic>> iceServers,
    required bool isVideo,
  }) async {
    _pc = await createPeerConnection({
      'iceServers': iceServers,
      'sdpSemantics': 'unified-plan',
    });

    _localStream = await navigator.mediaDevices.getUserMedia({
      'audio': true,
      'video': isVideo
          ? {'facingMode': 'user', 'mandatory': {}, 'optional': []}
          : false,
    });
    localRenderer.srcObject = _localStream;

    for (final track in _localStream!.getTracks()) {
      await _pc!.addTrack(track, _localStream!);
    }

    _pc!
      ..onIceCandidate = (candidate) {
        if (candidate.candidate != null) onIceCandidate?.call(candidate);
      }
      ..onTrack = (event) {
        if (event.streams.isNotEmpty) {
          remoteRenderer.srcObject = event.streams.first;
          onRemoteStream?.call();
        }
      };
  }

  /// Caller side: produce an SDP offer.
  Future<Map<String, dynamic>> createOffer() async {
    final offer = await _pc!.createOffer();
    await _pc!.setLocalDescription(offer);
    return {'sdp': offer.sdp, 'type': offer.type};
  }

  /// Callee side: given the remote offer, produce an SDP answer.
  Future<Map<String, dynamic>> createAnswer(Map<String, dynamic> offer) async {
    await _pc!.setRemoteDescription(
      RTCSessionDescription(offer['sdp'] as String?, offer['type'] as String?),
    );
    final answer = await _pc!.createAnswer();
    await _pc!.setLocalDescription(answer);
    return {'sdp': answer.sdp, 'type': answer.type};
  }

  /// Caller side: apply the answer that came back.
  Future<void> setRemoteAnswer(Map<String, dynamic> answer) async {
    await _pc!.setRemoteDescription(
      RTCSessionDescription(
          answer['sdp'] as String?, answer['type'] as String?),
    );
  }

  Future<void> addRemoteCandidate(Map<String, dynamic> data) async {
    await _pc?.addCandidate(
      RTCIceCandidate(
        data['candidate'] as String?,
        data['sdpMid'] as String?,
        (data['sdpMLineIndex'] as num?)?.toInt(),
      ),
    );
  }

  void toggleMic() {
    _micEnabled = !_micEnabled;
    for (final t in _localStream?.getAudioTracks() ?? const []) {
      t.enabled = _micEnabled;
    }
  }

  void toggleCamera() {
    _camEnabled = !_camEnabled;
    for (final t in _localStream?.getVideoTracks() ?? const []) {
      t.enabled = _camEnabled;
    }
  }

  Future<void> switchCamera() async {
    final track = _localStream?.getVideoTracks().firstOrNull;
    if (track != null) await Helper.switchCamera(track);
  }

  Future<void> dispose() async {
    try {
      for (final t in _localStream?.getTracks() ?? const []) {
        await t.stop();
      }
      await _localStream?.dispose();
      await _pc?.close();
      localRenderer.srcObject = null;
      remoteRenderer.srcObject = null;
      await localRenderer.dispose();
      await remoteRenderer.dispose();
    } catch (e) {
      if (kDebugMode) debugPrint('webrtc dispose error: $e');
    }
    _pc = null;
    _localStream = null;
  }
}

extension _FirstOrNull<E> on List<E> {
  E? get firstOrNull => isEmpty ? null : first;
}
