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

  /// The camera track being sent, and the stream that owns it when it isn't
  /// [_localStream] (after [restartCamera]).
  MediaStreamTrack? _videoTrack;
  MediaStream? _videoStream;

  /// The peer's media. Kept so the renderer can be re-pointed at it.
  MediaStream? _remoteStream;

  bool _isVideo = false;
  bool _frontCamera = true;
  bool _restartingCamera = false;

  /// Emitted for each locally-gathered ICE candidate → relay as
  /// `call:ice-candidate`.
  void Function(RTCIceCandidate candidate)? onIceCandidate;

  /// Fired when the remote stream first arrives (attach/refresh UI).
  VoidCallback? onRemoteStream;

  /// Fired on every ICE connection state change. Media (the voice) only
  /// flows while this is `connected` / `completed`; signaling can look fine
  /// while it is `failed`, which is a call nobody can hear.
  void Function(RTCIceConnectionState state)? onIceStateChanged;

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
    _isVideo = isVideo;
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

    // iOS routes a WebRTC call to the earpiece by default, so a video call held
    // at arm's length sounds silent. Video goes to the loudspeaker; audio stays
    // on the earpiece like a phone call. A headset/AirPods still takes over.
    try {
      await Helper.setSpeakerphoneOn(isVideo);
    } catch (e) {
      debugPrint('[WebRTC] speakerphone route failed: $e');
    }
    _videoTrack = _localStream!.getVideoTracks().firstOrNull;

    // Handlers go on before any track or description, so no event can fire
    // into an unset callback.
    _pc!
      ..onIceCandidate = (candidate) {
        if (candidate.candidate != null) onIceCandidate?.call(candidate);
      }
      ..onIceConnectionState = (state) {
        onIceStateChanged?.call(state);
      }
      ..onTrack = _onTrack;

    for (final track in _localStream!.getTracks()) {
      await _pc!.addTrack(track, _localStream!);
    }
  }

  /// Fires once per remote track — audio and video separately. The renderer
  /// is re-pointed on EVERY one, not just the first: the audio track usually
  /// lands first, and a renderer attached to a stream that has no video track
  /// yet stays black for the whole call (the "first call, can't see her" bug).
  Future<void> _onTrack(RTCTrackEvent event) async {
    MediaStream? stream =
        event.streams.isNotEmpty ? event.streams.first : null;
    if (stream == null) {
      // A track sent without a stream id: collect it into our own stream.
      _remoteStream ??= await createLocalMediaStream('remote');
      await _remoteStream!.addTrack(event.track);
      stream = _remoteStream;
    } else {
      _remoteStream = stream;
    }
    _attachRemote(stream!);
    onRemoteStream?.call();
  }

  void _attachRemote(MediaStream stream) {
    try {
      remoteRenderer.srcObject = stream;
    } catch (e) {
      // Renderer already disposed (call ended mid-event).
      if (kDebugMode) debugPrint('webrtc attach remote error: $e');
    }
  }

  /// Re-points the remote renderer at the peer's stream. Called once media
  /// actually flows (ICE connected) and when the app comes back on screen,
  /// so a video track that arrived after the first attach is always shown.
  void refreshRemoteVideo() {
    final stream = _remoteStream;
    if (stream != null) _attachRemote(stream);
  }

  /// Re-opens the camera and swaps it into the live call without
  /// renegotiating.
  ///
  /// Android (and iOS) deny the camera to an app that isn't on screen. A call
  /// answered from the lock screen / notification / background starts with a
  /// camera track that never produces a frame — the other side sees nothing
  /// while this side, which only needs to *receive*, sees them fine. Same
  /// after going to the background mid-call. The controller calls this when
  /// the app is back in the foreground.
  Future<void> restartCamera() async {
    final pc = _pc;
    if (!_isVideo || pc == null || _restartingCamera) return;
    _restartingCamera = true;
    try {
      // Release the old capturer first: many phones open one camera at a time.
      final old = _videoTrack;
      if (old != null) {
        try {
          await old.stop();
        } catch (_) {}
      }
      final fresh = await navigator.mediaDevices.getUserMedia({
        'audio': false,
        'video': {
          'facingMode': _frontCamera ? 'user' : 'environment',
          'mandatory': {},
          'optional': [],
        },
      });
      final track = fresh.getVideoTracks().firstOrNull;
      if (track == null || _pc == null) {
        await fresh.dispose();
        return;
      }
      track.enabled = _camEnabled;
      for (final sender in await pc.getSenders()) {
        if (sender.track?.kind == 'video' || sender.track?.id == old?.id) {
          await sender.replaceTrack(track);
        }
      }
      final previous = _videoStream;
      _videoTrack = track;
      _videoStream = fresh;
      localRenderer.srcObject = fresh;
      if (previous != null) {
        try {
          await previous.dispose();
        } catch (_) {}
      }
    } finally {
      _restartingCamera = false;
    }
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

  /// Caller side, after the media path dropped: gather fresh candidates and
  /// produce a new offer for the same call. The callee answers it like the
  /// first one.
  Future<Map<String, dynamic>?> createIceRestartOffer() async {
    final pc = _pc;
    if (pc == null) return null;
    await pc.restartIce();
    final offer = await pc.createOffer({'iceRestart': true});
    await pc.setLocalDescription(offer);
    return {'sdp': offer.sdp, 'type': offer.type};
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
    _videoTrack?.enabled = _camEnabled;
  }

  Future<void> switchCamera() async {
    final track = _videoTrack;
    if (track == null) return;
    await Helper.switchCamera(track);
    _frontCamera = !_frontCamera;
  }

  /// Each step on its own: one throwing used to skip everything after it.
  ///
  /// The peer connection is disposed, not just closed. On Android,
  /// flutter_webrtc only releases the call audio mode / audio focus once the
  /// last peer connection is *disposed*; a closed-but-undisposed one kept it
  /// marked active, so the next call skipped re-activating audio — and if
  /// another app (WhatsApp, a phone call, music) had taken audio focus in
  /// between, that next call was silent.
  Future<void> dispose() async {
    onIceStateChanged = null;
    Future<void> step(String what, Future<void> Function() action) async {
      try {
        await action();
      } catch (e) {
        if (kDebugMode) debugPrint('webrtc dispose ($what) error: $e');
      }
    }

    for (final t in _localStream?.getTracks() ?? const <MediaStreamTrack>[]) {
      await step('track', t.stop);
    }
    await step('video track', () async => _videoTrack?.stop());
    await step('video stream', () async => _videoStream?.dispose());
    await step('stream', () async => _localStream?.dispose());
    await step('pc close', () async => _pc?.close());
    await step('pc dispose', () async => _pc?.dispose());
    localRenderer.srcObject = null;
    remoteRenderer.srcObject = null;
    await step('local renderer', localRenderer.dispose);
    await step('remote renderer', remoteRenderer.dispose);
    _pc = null;
    _localStream = null;
    _videoTrack = null;
    _videoStream = null;
    _remoteStream = null;
  }
}

extension _FirstOrNull<E> on List<E> {
  E? get firstOrNull => isEmpty ? null : first;
}
