import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:get/get.dart';
import 'package:permission_handler/permission_handler.dart';

import '../core/config/app_config.dart';
import '../core/network/socket_service.dart';
import '../core/notifications/callkit_ui.dart';
import '../core/notifications/push_service.dart';
import '../core/webrtc/webrtc_service.dart';
import '../data/repositories/call_repository.dart';
import '../views/call/call_view.dart';
import 'wallet_controller.dart';

/// The phase of the single active call (only one at a time).
enum CallPhase { idle, outgoing, incoming, connecting, ongoing, ended }

/// Why a call ended — drives the end-of-call copy.
enum CallEndReason {
  none,
  endedByParticipant,
  insufficientBalance,
  rejected,
  missed,
  cancelled,

  /// Refused before it started — the creator is unavailable, blocked us, or
  /// gated this call type behind a subscription.
  refused,
  error,
}

/// Owns the entire call lifecycle: signaling (via [SocketService]), media (via
/// [WebRTCService]), and live billing (`call:billing-tick`). Exactly one call
/// is modelled at a time. A single [CallView] renders whichever phase is active.
class CallController extends GetxController with WidgetsBindingObserver {
  CallController({
    required SocketService socket,
    required CallRepository repository,
    required WalletController wallet,
  })  : _socket = socket,
        _repo = repository,
        _wallet = wallet;

  final SocketService _socket;
  final CallRepository _repo;
  final WalletController _wallet;

  // ── Observable call state ─────────────────────────────────────────────
  final Rx<CallPhase> phase = CallPhase.idle.obs;
  final RxString peerName = ''.obs;
  final RxString callType = 'audio'.obs; // "audio" | "video"
  final RxBool isCaller = false.obs;
  final RxBool micEnabled = true.obs;
  final RxBool camEnabled = true.obs;
  final RxBool remoteConnected = false.obs;

  /// Billing (paid calls only). `minutesBilled` (blocks billed — the name
  /// predates admin-set billing blocks) and `callerBalance` come straight off
  /// `call:billing-tick`, the authoritative in-call source.
  ///
  /// Each block is charged as it STARTS, so the first tick lands the moment
  /// the call connects. [callerBalance] is still seeded from the wallet at
  /// call start so the caller never stares at a dash while ringing.
  final RxInt minutesBilled = 0.obs;
  final RxnInt callerBalance = RxnInt();

  /// Coins per block as THIS side sees them: the price for the caller, and
  /// only what the creator earns for the creator — a creator is never sent
  /// the price the caller pays.
  final RxInt ratePerMinute = 0.obs;

  /// Seconds one [ratePerMinute] buys. 60 unless an admin set another block.
  final RxInt blockSeconds = 60.obs;

  /// True once a `call:billing-tick` has set [callerBalance]. After that the
  /// socket is authoritative and a slower `GET /api/wallet` must never
  /// overwrite it with a staler number.
  bool _balanceFromTick = false;

  /// Local elapsed-time display only (NOT billing — the server bills blocks).
  final RxInt elapsedSeconds = 0.obs;

  final Rx<CallEndReason> endReason = CallEndReason.none.obs;

  String? _callId;
  WebRTCService? _rtc;
  Timer? _elapsedTimer;

  bool _listenersBound = false;
  Future<void>? _setupFuture;
  Map<String, dynamic>? _pendingOffer;
  final List<Map<String, dynamic>> _pendingCandidates = [];
  bool _remoteDescriptionSet = false;

  bool get isVideo => callType.value == 'video';

  /// What the caller has been charged (or, for the creator, earned). Blocks
  /// are prepaid, so this already covers the block in progress and moves in
  /// whole steps on each `call:billing-tick`.
  int get costSoFar => minutesBilled.value * ratePerMinute.value;

  /// Seconds until the next block is charged. The server owns the interval;
  /// this is a display countdown, never a billing timer.
  int get secondsToNextCharge =>
      blockSeconds.value - (elapsedSeconds.value % blockSeconds.value);

  /// True once the caller can afford roughly one more block or less. Only
  /// the caller sees it — the creator is never sent the caller's balance.
  bool get lowBalance {
    final balance = callerBalance.value;
    final rate = ratePerMinute.value;
    if (balance == null || rate <= 0) return false;
    return balance < rate * 2;
  }

  /// A paid call is one with a non-zero snapshot. A free call never emits a
  /// single `call:billing-tick`, and waiting for one would hang the UI.
  bool get isPaidCall => ratePerMinute.value > 0;

  // ── Socket wiring ─────────────────────────────────────────────────────

  @override
  void onInit() {
    super.onInit();
    registerListeners();
    // A socket that drops mid-call means the call is over — the guides are
    // explicit that no `call:ended` follows a server restart.
    _socket.addDisconnectListener(onSocketDisconnected);
    WidgetsBinding.instance.addObserver(this);
  }

  /// Whether the app is on screen. A ring that arrives while it is not also
  /// goes to the native call screen — nobody is looking at the in-app one.
  bool _foreground = true;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed ||
        state == AppLifecycleState.inactive;
    // Back on screen with a call still ringing: the in-app ring screen takes
    // over from the native one, which would otherwise keep ringing over it.
    final id = _callId;
    if (_foreground && phase.value == CallPhase.incoming && id != null) {
      CallKitUi.hideRinging(id);
    }

    // The OS takes the camera from an app that leaves the screen (locked,
    // backgrounded, covered by the native call screen); coming back, re-open
    // it or the other side stares at a frozen / black picture.
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden) {
      if (_inVideoCall) _cameraStale = true;
    } else if (state == AppLifecycleState.resumed) {
      if (_cameraStale) _refreshCamera();
      _rtc?.refreshRemoteVideo();
    }
  }

  /// Set when this side's camera may have been opened (or kept) while the app
  /// was off screen, so its track sends nothing. Cleared by [_refreshCamera].
  bool _cameraStale = false;

  bool get _inVideoCall =>
      isVideo &&
      (phase.value == CallPhase.connecting ||
          phase.value == CallPhase.ongoing);

  static bool get _appResumed =>
      WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;

  Future<void> _refreshCamera() async {
    // The first camera must exist before it can be replaced.
    await _setupFuture;
    final rtc = _rtc;
    if (rtc == null || !_inVideoCall || !_appResumed) return;
    _cameraStale = false;
    try {
      await rtc.restartCamera();
    } catch (e) {
      if (kDebugMode) debugPrint('camera restart failed: $e');
    }
  }

  /// Calls this phone has finished with. The server replays a still-ringing
  /// call to every new socket; a replay of one of these must not ring again.
  final Set<String> _doneCallIds = {};

  /// Registers all `call:*` handlers exactly once. [SocketService] keeps them
  /// across reconnects, so this must not run again per connect or every event
  /// would be handled twice.
  void registerListeners() {
    if (_listenersBound) return;
    _listenersBound = true;
    _socket
      ..on('call:initiated', (d) => _callId = _asMap(d)['callId']?.toString())
      ..on('call:ring', _onRing)
      ..on('call:accepted', _onAccepted)
      ..on('call:offer', _onOffer)
      ..on('call:answer', _onAnswer)
      ..on('call:ice-candidate', _onIceCandidate)
      ..on('call:rejected', (_) => _finish(CallEndReason.rejected))
      ..on('call:missed', (_) => _finish(CallEndReason.missed))
      ..on('call:cancelled', (_) => _finish(CallEndReason.cancelled))
      ..on('call:ended', _onEnded)
      ..on('call:billing-tick', _onBillingTick)
      ..on('call:error', _onError);
  }

  bool get listenersBound => _listenersBound;

  /// Supplied by the creator console so an incoming call can show what the
  /// creator EARNS per block (never the caller's price) and the block length.
  ({int earn, int blockSeconds})? Function(String callType)? providerRateResolver;

  /// Also supplied by the creator console: whether this creator is accepting
  /// that call type at all.
  ///
  /// It exists because audio and video are two switches in the studio while the
  /// backend still stores one combined `acceptingCalls` (Gap 16), so a video
  /// call can reach a creator who has video switched off. Rather than ring her
  /// camera anyway, the app declines it the same way she would have — the caller
  /// gets `call:rejected`, which is exactly what it would be.
  bool Function(String callType)? providerAcceptsCallType;

  // ── Outgoing call ─────────────────────────────────────────────────────

  /// Caller taps "call" on a creator profile. [rate] is the per-minute price
  /// the verdict quoted, and it is what the call locks in — the server
  /// snapshots the same number at `call:initiate` and never changes it again
  /// for this call, so total charged is always `minutesBilled × rate`.
  Future<void> startCallWithCreator({
    required String creatorId,
    required String name,
    required String type,
    required int rate,
    int blockSeconds = 60,
  }) =>
      _begin(id: creatorId, name: name, type: type, rate: rate, block: blockSeconds);

  Future<void> _begin({
    required String id,
    required String name,
    required String type,
    required int rate,
    required int block,
  }) async {
    if (phase.value != CallPhase.idle) return;

    // Signaling must be live, otherwise call:initiate goes nowhere and the
    // call screen would hang on "Calling…" forever.
    if (!_socket.isConnected) {
      _toast('Not connected',
          'Still connecting to the call server — try again in a moment.');
      return;
    }

    if (!await _ensurePermissions(type == 'video')) return;

    _reset();
    isCaller.value = true;
    callType.value = type;
    peerName.value = name;
    ratePerMinute.value = rate;
    blockSeconds.value = block;
    // Show the money side of the call from the first frame.
    callerBalance.value = _wallet.balance.value;
    _refreshCallerBalance();
    phase.value = CallPhase.outgoing;

    _openCallView();
    _socket.emit('call:initiate', {'providerId': id, 'callType': type});
    _startOutgoingTimeout();
  }

  /// Re-reads the wallet at rest and adopts it, unless a billing tick has
  /// already spoken. Fire-and-forget: a call must never wait on it.
  void _refreshCallerBalance() {
    if (!isCaller.value) return;
    _wallet.load().then((_) {
      if (!_balanceFromTick && phase.value != CallPhase.idle) {
        callerBalance.value = _wallet.balance.value;
      }
    }).catchError((_) {
      // The seeded figure stands; a wallet read failing is not a call error.
    });
  }

  void _toast(String title, String message) {
    Get.snackbar(
      title,
      message,
      snackPosition: SnackPosition.BOTTOM,
      borderRadius: 14,
    );
  }

  /// Backstop if the server never responds to `call:initiate` (no `call:ring`
  /// ack, no `call:accepted`, no `call:error`) — e.g. Phase 2 signaling not
  /// deployed or the socket silently died. The backend's own 30s ring timeout
  /// normally fires `call:missed` first; this only catches total silence.
  Timer? _outgoingTimeout;
  void _startOutgoingTimeout() {
    _outgoingTimeout?.cancel();
    _outgoingTimeout = Timer(const Duration(seconds: 40), () {
      final stalled = phase.value == CallPhase.outgoing ||
          (phase.value == CallPhase.connecting && !remoteConnected.value);
      if (stalled) {
        endMessage =
            'Couldn\'t reach the call server. The person may be offline, or calling isn\'t available right now.';
        _finish(CallEndReason.error);
      }
    });
  }

  // ── Incoming call ─────────────────────────────────────────────────────

  void _onRing(dynamic data) {
    // Only take a new ring when idle (single-call model).
    if (phase.value != CallPhase.idle) return;
    final map = _asMap(data);
    if (_doneCallIds.contains(map['callId']?.toString())) return;
    final ringType = (map['callType'] ?? 'audio').toString();

    // A call type this creator has switched off is declined before anything is
    // shown — no ring, no screen, nothing to dismiss. See
    // [providerAcceptsCallType] for why the client has to do this at all.
    if (!(providerAcceptsCallType?.call(ringType) ?? true)) {
      final callId = map['callId']?.toString();
      if (callId != null) _socket.emit('call:reject', {'callId': callId});
      return;
    }

    _callId = map['callId']?.toString();
    isCaller.value = false;
    callType.value = ringType;
    peerName.value = (map['callerName'] ?? 'Unknown').toString();
    // The ring payload carries no money. The creator's own earning rate is
    // the same figure in practice; the authoritative one arrives on
    // `call:accepted` as `earnPerBlock`.
    final earning = providerRateResolver?.call(callType.value);
    ratePerMinute.value = earning?.earn ?? 0;
    blockSeconds.value = earning?.blockSeconds ?? 60;
    phase.value = CallPhase.incoming;

    // Answered from the notification before this ring arrived: skip the
    // ringing screen and pick straight up.
    if (_callId != null && PushService.instance.takeAnswer(_callId!)) {
      _openCallView();
      acceptCall(viaCallKit: true);
      return;
    }

    _openCallView();
    // Backgrounded but still connected (Android keeps the socket a while):
    // ring on the lock screen too. The `call` push does the same, and
    // CallKitUi de-duplicates by call id, so it rings once.
    if (!_foreground && _callId != null) {
      CallKitUi.showIncoming(
        callId: _callId!,
        callerName: peerName.value,
        isVideo: isVideo,
        ringsFor: AppConfig.ringTimeout,
      );
    }
  }

  /// Whether [callId] is the call ringing on screen right now.
  bool isRingingFor(String callId) =>
      phase.value == CallPhase.incoming && _callId == callId;

  /// Provider accepts the incoming call — from the in-app screen, or with
  /// [viaCallKit] from the native call screen, which then stays up as the
  /// live call's system presence (and, on Android, the foreground service that
  /// keeps the microphone alive while the app is in the background).
  Future<void> acceptCall({bool viaCallKit = false}) async {
    final id = _callId;
    if (phase.value != CallPhase.incoming || id == null) return;
    if (!await _ensurePermissions(isVideo)) {
      declineCall();
      return;
    }
    if (_callId != id || phase.value != CallPhase.incoming) return;
    // Answered in-app: the lock-screen copy of the ring goes.
    if (!viaCallKit) CallKitUi.dismiss(id);
    _doneCallIds.add(id);
    phase.value = CallPhase.connecting;
    // Kick off media setup now so we're ready for the incoming offer.
    _setupFuture = _setupMedia();
    _socket.emit('call:accept', {'callId': _callId});
  }

  /// Provider rejects the incoming call. The decliner just returns to where
  /// they were — no "call ended" screen for your own action.
  void declineCall() {
    final id = _callId;
    if (id != null) {
      _socket.emit('call:reject', {'callId': id});
      _doneCallIds.add(id);
    }
    _closeLocally();
  }

  /// Hang-up from the native UI of a live call (the Android ongoing-call
  /// notification, the iOS call screen).
  void endedFromCallKit(String callId) {
    if (_callId != callId) return;
    if (phase.value == CallPhase.ongoing ||
        phase.value == CallPhase.connecting ||
        phase.value == CallPhase.outgoing) {
      hangUp();
    }
  }

  /// Re-shows the call screen after a navigation that replaced the whole
  /// stack (the splash routing into the app) swept it away.
  void reopenCallViewIfActive() {
    if (phase.value != CallPhase.idle) _openCallView();
  }

  // ── Negotiation ───────────────────────────────────────────────────────

  Future<void> _onAccepted(dynamic data) async {
    if (_callId == null) return;
    // The caller is sent the price, the creator only what they earn.
    final accepted = _asMap(data);
    final rate = (accepted[isCaller.value ? 'rate' : 'earnPerBlock'] as num?)?.toInt();
    if (rate != null) ratePerMinute.value = rate;
    final block = (accepted['blockSeconds'] as num?)?.toInt();
    if (block != null && block > 0) blockSeconds.value = block;
    phase.value = CallPhase.connecting;
    // The moment the other side picks up is exactly when the caller looks at
    // their balance, and it may have moved since the profile screen.
    _refreshCallerBalance();
    _setupFuture ??= _setupMedia();
    await _setupFuture;

    if (isCaller.value) {
      // Caller creates and sends the offer once media is ready.
      final offer = await _rtc!.createOffer();
      _socket.emit('call:offer', {'callId': _callId, 'payload': offer});
    }
    _flushPendingOffer();
  }

  Future<void> _onOffer(dynamic data) async {
    final payload = _asMap(_asMap(data)['payload']);
    // Buffer until media setup has at least started (provider side).
    if (_setupFuture == null) {
      _pendingOffer = payload;
      return;
    }
    // Wait for setup to fully complete before answering.
    await _setupFuture;
    if (_rtc == null) {
      _pendingOffer = payload;
      return;
    }
    final answer = await _rtc!.createAnswer(payload);
    _remoteDescriptionSet = true;
    await _flushCandidates();
    _socket.emit('call:answer', {'callId': _callId, 'payload': answer});
    _goOngoing();
  }

  Future<void> _onAnswer(dynamic data) async {
    final payload = _asMap(_asMap(data)['payload']);
    await _rtc?.setRemoteAnswer(payload);
    _remoteDescriptionSet = true;
    await _flushCandidates();
    _goOngoing();
  }

  Future<void> _onIceCandidate(dynamic data) async {
    final payload = _asMap(_asMap(data)['payload']);
    if (!_remoteDescriptionSet || _rtc == null) {
      _pendingCandidates.add(payload);
      return;
    }
    await _rtc!.addRemoteCandidate(payload);
  }

  void _flushPendingOffer() {
    final offer = _pendingOffer;
    if (offer != null) {
      _pendingOffer = null;
      _onOffer({'payload': offer});
    }
  }

  Future<void> _flushCandidates() async {
    if (_rtc == null) return;
    for (final c in _pendingCandidates) {
      await _rtc!.addRemoteCandidate(c);
    }
    _pendingCandidates.clear();
  }

  Future<void> _setupMedia() async {
    _rtc = WebRTCService();
    await _rtc!.initRenderers();
    _rtc!
      ..onIceCandidate = (RTCIceCandidate c) {
        _socket.emit('call:ice-candidate', {
          'callId': _callId,
          'payload': {
            'candidate': c.candidate,
            'sdpMid': c.sdpMid,
            'sdpMLineIndex': c.sdpMLineIndex,
          },
        });
      }
      ..onRemoteStream = () {
        remoteConnected.value = true;
      }
      ..onIceStateChanged = _onIceState;

    // Answered from the lock screen, a notification or the native call
    // screen: the camera opens while the app isn't visible and gives no
    // frames. That was the "first call she can see him, he can't see her —
    // call again and it works" bug: the second call is answered in the app.
    if (isVideo && !_appResumed) _cameraStale = true;

    final ice = await _iceServers();
    await _rtc!.setup(iceServers: ice, isVideo: isVideo);
    micEnabled.value = true;
    camEnabled.value = true;

    // Came on screen while the camera was opening: the resume handler ran
    // before there was anything to restart, so do it now.
    if (_cameraStale && _appResumed) unawaited(_refreshCamera());
  }

  // ── Media path watchdog ─────────────────────────────────────────────
  //
  // The call is "ongoing" once the offer/answer is exchanged, but the voice
  // only flows once ICE connects. A Wi-Fi ↔ mobile-data switch or a strict
  // NAT can leave ICE `disconnected` / `failed` while everything else looks
  // fine — a silent call that keeps billing. So: on a drop, the caller
  // restarts ICE; if media doesn't come back in time, end the call.

  Timer? _iceWatchdog;
  bool _iceRestarted = false;
  static const _iceGrace = Duration(seconds: 4);
  static const _iceGiveUp = Duration(seconds: 15);

  void _onIceState(RTCIceConnectionState state) {
    if (kDebugMode) debugPrint('call ICE state: $state');
    switch (state) {
      case RTCIceConnectionState.RTCIceConnectionStateConnected:
      case RTCIceConnectionState.RTCIceConnectionStateCompleted:
        // Media flows from here: make sure the peer's video is on screen,
        // whichever order its tracks arrived in.
        _rtc?.refreshRemoteVideo();
        _iceWatchdog?.cancel();
        _iceWatchdog = null;
        _iceRestarted = false;
        break;
      case RTCIceConnectionState.RTCIceConnectionStateDisconnected:
        // Often recovers by itself within a couple of seconds.
        _iceWatchdog ??= Timer(_iceGrace, _recoverMedia);
        break;
      case RTCIceConnectionState.RTCIceConnectionStateFailed:
        _iceWatchdog?.cancel();
        _iceWatchdog = null;
        _recoverMedia();
        break;
      default:
        break;
    }
  }

  Future<void> _recoverMedia() async {
    _iceWatchdog?.cancel();
    final active = phase.value == CallPhase.ongoing ||
        phase.value == CallPhase.connecting;
    if (!active || _rtc == null || _callId == null) return;
    // Only the caller re-offers — both sides doing it at once would collide.
    if (isCaller.value && !_iceRestarted) {
      _iceRestarted = true;
      try {
        final offer = await _rtc!.createIceRestartOffer();
        if (offer != null) {
          _socket.emit('call:offer', {'callId': _callId, 'payload': offer});
        }
      } catch (e) {
        if (kDebugMode) debugPrint('ICE restart failed: $e');
      }
    }
    _iceWatchdog = Timer(_iceGiveUp, _giveUpOnMedia);
  }

  void _giveUpOnMedia() {
    _iceWatchdog = null;
    final active = phase.value == CallPhase.ongoing ||
        phase.value == CallPhase.connecting;
    if (!active || _callId == null) return;
    _socket.emit('call:end', {'callId': _callId});
    endMessage = 'Call ended — the connection was lost';
    _finish(CallEndReason.error);
  }

  void _stopIceWatchdog() {
    _iceWatchdog?.cancel();
    _iceWatchdog = null;
    _iceRestarted = false;
  }

  Future<List<Map<String, dynamic>>> _iceServers() async {
    try {
      final servers = await _repo.getIceServers();
      if (servers.isNotEmpty) return servers;
    } catch (e) {
      if (kDebugMode) debugPrint('turn-credentials failed: $e');
    }
    // Fallback so same-LAN / easy-NAT calls still connect via STUN.
    return [
      {'urls': 'stun:stun.l.google.com:19302'},
    ];
  }

  void _goOngoing() {
    if (phase.value == CallPhase.ongoing) return;
    _outgoingTimeout?.cancel();
    phase.value = CallPhase.ongoing;
    _startElapsedTimer();
    final id = _callId;
    if (id != null) CallKitUi.markConnected(id);
  }

  // ── Billing ───────────────────────────────────────────────────────────

  void _onBillingTick(dynamic data) {
    final map = _asMap(data);
    minutesBilled.value =
        (map['minutesBilled'] as num?)?.toInt() ?? minutesBilled.value;
    final block = (map['blockSeconds'] as num?)?.toInt();
    if (block != null && block > 0) blockSeconds.value = block;
    final balance = (map['callerBalance'] as num?)?.toInt();
    if (balance != null) {
      _balanceFromTick = true;
      callerBalance.value = balance;
      // The caller's own wallet balance just changed — keep the tab in sync.
      if (isCaller.value) _wallet.updateBalance(balance);
    }
  }

  // ── Ending ────────────────────────────────────────────────────────────

  /// Local user hangs up / cancels. Your own action returns you to the app
  /// immediately — the "why did it end" screen is only for remote/forced ends.
  void hangUp() {
    if (_callId != null &&
        phase.value != CallPhase.ended &&
        phase.value != CallPhase.idle) {
      _socket.emit('call:end', {'callId': _callId});
    }
    _closeLocally();
  }

  /// Tear down locally (media, notification, wallet refresh) and pop the call
  /// screen. Used for user-initiated end/decline/cancel.
  void _closeLocally() {
    final wasCaller = isCaller.value;
    _elapsedTimer?.cancel();
    final id = _callId;
    if (id != null) {
      _doneCallIds.add(id);
      CallKitUi.dismiss(id);
    }
    _stopIceWatchdog();
    _rtc?.dispose();
    _rtc = null;
    _reset();
    if (Get.currentRoute.contains('CallView')) Get.back();
    if (wasCaller) _wallet.load();
  }

  void _onEnded(dynamic data) {
    final reason = _asMap(data)['reason']?.toString();
    _finish(reason == 'insufficient_balance'
        ? CallEndReason.insufficientBalance
        : CallEndReason.endedByParticipant);
  }

  void _onError(dynamic data) {
    final map = _asMap(data);
    final code = map['code']?.toString() ?? 'error';
    final message = map['message']?.toString() ?? 'Call failed';
    needsSubscription.value = code == 'subscription_required';
    needsTopUp.value = code == 'insufficient_balance';
    endMessage = _errorCopy(code, message);
    _finish(
      code == 'subscription_required' ||
              code == 'creator_unavailable' ||
              code == 'blocked' ||
              code == 'insufficient_balance'
          ? CallEndReason.refused
          : CallEndReason.error,
    );
  }

  /// Human copy shown on the end screen — set from reason/error.
  String? endMessage;

  /// Idempotent teardown: safe to call from an explicit hangup, a peer
  /// `call:ended`, an error, or a socket disconnect.
  void _finish(CallEndReason reason) {
    if (phase.value == CallPhase.ended || phase.value == CallPhase.idle) {
      // Already torn down; only refine the reason if we had none.
      if (endReason.value == CallEndReason.none) endReason.value = reason;
      return;
    }
    endReason.value = reason;
    endMessage ??= _reasonCopy(reason);
    phase.value = CallPhase.ended;
    _elapsedTimer?.cancel();
    _outgoingTimeout?.cancel();
    final id = _callId;
    if (id != null) {
      _doneCallIds.add(id);
      CallKitUi.dismiss(id);
    }
    // Refresh the wallet at rest after a paid call settles.
    if (isCaller.value) _wallet.load();
    _stopIceWatchdog();
    _rtc?.dispose();
    _rtc = null;
  }

  /// Called by the socket layer when the connection drops mid-call — per the
  /// guides, a disconnect during a call means the call is over.
  void onSocketDisconnected() {
    if (phase.value == CallPhase.ongoing ||
        phase.value == CallPhase.connecting ||
        phase.value == CallPhase.outgoing) {
      _finish(CallEndReason.endedByParticipant);
    }
  }

  /// Dismiss the ended screen and return to idle.
  void dismiss() {
    _reset();
    if (Get.currentRoute.contains('CallView')) Get.back();
  }

  void _reset() {
    phase.value = CallPhase.idle;
    endReason.value = CallEndReason.none;
    needsSubscription.value = false;
    needsTopUp.value = false;
    endMessage = null;
    peerName.value = '';
    minutesBilled.value = 0;
    callerBalance.value = null;
    ratePerMinute.value = 0;
    blockSeconds.value = 60;
    elapsedSeconds.value = 0;
    _balanceFromTick = false;
    remoteConnected.value = false;
    isCaller.value = false;
    _callId = null;
    _setupFuture = null;
    _pendingOffer = null;
    _pendingCandidates.clear();
    _remoteDescriptionSet = false;
    _cameraStale = false;
    _elapsedTimer?.cancel();
    _outgoingTimeout?.cancel();
  }

  // ── Media controls (exposed to the ongoing screen) ────────────────────

  WebRTCService? get rtc => _rtc;

  void toggleMic() {
    _rtc?.toggleMic();
    micEnabled.value = _rtc?.micEnabled ?? true;
  }

  void toggleCamera() {
    _rtc?.toggleCamera();
    camEnabled.value = _rtc?.camEnabled ?? true;
  }

  void switchCamera() => _rtc?.switchCamera();

  // ── Helpers ───────────────────────────────────────────────────────────

  void _startElapsedTimer() {
    _elapsedTimer?.cancel();
    elapsedSeconds.value = 0;
    _elapsedTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      elapsedSeconds.value++;
    });
  }

  void _openCallView() {
    if (!Get.currentRoute.contains('CallView')) {
      Get.to(() => const CallView(), fullscreenDialog: true);
    }
  }

  /// Asks for the microphone (and camera for video), and explains what to do
  /// when it can't be had. Returns true only when every one is granted.
  ///
  /// iOS shows its prompt exactly ONCE per permission: after "Don't Allow"
  /// every later request returns permanentlyDenied with no prompt, so the only
  /// way back is the app's page in Settings — offered here, instead of a toast
  /// that leaves the user stuck. (permission_handler also needs the
  /// PERMISSION_* macros in ios/Podfile, or iOS reports every permission as
  /// permanently denied without ever asking.)
  Future<bool> _ensurePermissions(bool video) async {
    final needed = <Permission>[Permission.microphone];
    if (video) needed.add(Permission.camera);
    final statuses = await needed.request();
    if (statuses.values.every((s) => s.isGranted || s.isLimited)) return true;

    final missing = video ? 'microphone and camera' : 'microphone';
    final blocked = statuses.values
        .any((s) => s.isPermanentlyDenied || s.isRestricted);
    if (!blocked) {
      _toast('Permission needed',
          'Allow $missing access to ${video ? 'video' : 'audio'} call.');
      return false;
    }
    final open = await Get.dialog<bool>(
      AlertDialog(
        title: const Text('Allow access in Settings'),
        content: Text(
          'Calls need your $missing. Open Settings and turn on '
          '${video ? 'Microphone and Camera' : 'Microphone'} for this app, '
          'then try again.',
        ),
        actions: [
          TextButton(
            onPressed: () => Get.back(result: false),
            child: const Text('Not now'),
          ),
          TextButton(
            onPressed: () => Get.back(result: true),
            child: const Text('Open Settings'),
          ),
        ],
      ),
    );
    if (open == true) await openAppSettings();
    return false;
  }

  Map<String, dynamic> _asMap(dynamic data) {
    if (data is Map) {
      return data.map((k, v) => MapEntry(k.toString(), v));
    }
    return <String, dynamic>{};
  }

  String _reasonCopy(CallEndReason reason) {
    switch (reason) {
      case CallEndReason.insufficientBalance:
        return isCaller.value
            ? 'Call ended — you ran out of balance'
            : 'Call ended — the caller ran out of balance';
      case CallEndReason.rejected:
        return isCaller.value ? 'Call declined' : 'Call declined';
      case CallEndReason.missed:
        return 'No answer';
      case CallEndReason.cancelled:
        return 'Call cancelled';
      case CallEndReason.refused:
        return 'Couldn\'t start the call';
      case CallEndReason.error:
        return 'Call failed';
      case CallEndReason.endedByParticipant:
      case CallEndReason.none:
        return 'Call ended';
    }
  }

  /// Copy for a `call:error`, which is the race-condition backstop for a
  /// verdict that changed between loading the profile and tapping the button.
  /// The server checks in a fixed order and only the first failure is
  /// reported, so this is a switch on the code — never a chain of our own
  /// checks.
  String _errorCopy(String code, String message) {
    switch (code) {
      case 'insufficient_balance':
        return 'You don\'t have enough coins to start this call.';
      case 'provider_offline':
        return 'This person is offline right now.';
      case 'busy':
        return 'This person is on another call.';
      case 'creator_unavailable':
        return 'Not available right now.';
      case 'blocked':
        return 'This person is no longer available.';
      case 'subscription_required':
        return 'Subscribe to ${peerName.value} to start this call.';
      case 'call_unavailable':
        return 'This call has already ended.';
      case 'not_found':
        return 'This person is no longer available.';
      default:
        return message;
    }
  }

  /// True when the last failure was one the user can act on by subscribing
  /// rather than topping up — the two must never be confused, because the
  /// server's ordering exists precisely so we do not sell credits to someone
  /// who needs a subscription (or who is blocked).
  final RxBool needsSubscription = false.obs;
  final RxBool needsTopUp = false.obs;

  @override
  void onClose() {
    WidgetsBinding.instance.removeObserver(this);
    _elapsedTimer?.cancel();
    _rtc?.dispose();
    super.onClose();
  }
}
