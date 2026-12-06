import 'package:flutter/foundation.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;

import '../constants/api_constants.dart';
import '../constants/app_branding.dart';

/// Thin wrapper around the Socket.IO connection. The JWT is passed in the
/// handshake `auth` (not a header) exactly as the calling guide requires.
///
/// One connection carries both `call:*` and `chat:*`. Because every reconnect
/// produces a brand-new underlying socket, handlers are registered *here*
/// once and re-bound automatically on each connect — a controller that
/// registered before a drop keeps working after it without re-registering.
class SocketService {
  io.Socket? _socket;

  /// Event name → handlers, kept across reconnects so they can be re-bound.
  final Map<String, List<void Function(dynamic)>> _handlers = {};

  /// Fired after every successful (re)connect and every disconnect. Chat uses
  /// the connect hook to backfill its transcript; calling uses the disconnect
  /// hook to tear a live call down.
  final List<VoidCallback> _onConnect = [];
  final List<VoidCallback> _onDisconnect = [];

  bool get isConnected => _socket?.connected ?? false;

  /// True once a socket exists at all — distinguishes "still connecting" from
  /// "never signed in", which the chat composer needs in order to show the
  /// right disabled reason.
  bool get hasSocket => _socket != null;

  /// The last handshake failure, if the connection was rejected outright
  /// (bad/expired token, server down). Cleared on a successful connect.
  Object? lastConnectError;

  void addConnectListener(VoidCallback listener) {
    if (!_onConnect.contains(listener)) _onConnect.add(listener);
  }

  void addDisconnectListener(VoidCallback listener) {
    if (!_onDisconnect.contains(listener)) _onDisconnect.add(listener);
  }

  void removeConnectListener(VoidCallback listener) =>
      _onConnect.remove(listener);

  void removeDisconnectListener(VoidCallback listener) =>
      _onDisconnect.remove(listener);

  /// Opens (or reopens) the connection for a logged-in user. Safe to call
  /// again with a new token — it tears down any previous socket first, then
  /// re-binds every handler registered through [on].
  void connect(String token) {
    _closeSocket();

    final socket = io.io(
      ApiConstants.baseUrl,
      io.OptionBuilder()
          .setTransports(['websocket'])
          // A fresh connection every time. socket_io_client (2.0.3) caches one
          // Manager per host and looks the namespace up by the URL's path —
          // "" for our base URL — while storing it under "/", so the lookup
          // never matches and the cached Manager hands back the *previous*
          // socket, auth and all. Signing out and into another account without
          // restarting then connected as the old account: it showed as online
          // in discovery, and the new one didn't.
          .enableForceNew()
          .disableAutoConnect()
          .setAuth({'token': token, 'app': AppBranding.clientAppId}) // JWT string, no "Bearer " prefix
          .build(),
    );

    socket
      ..onConnect((_) {
        lastConnectError = null;
        if (kDebugMode) debugPrint('🔌 socket connected: ${socket.id}');
        for (final listener in List.of(_onConnect)) {
          listener();
        }
      })
      ..onConnectError((e) {
        lastConnectError = e as Object?;
        if (kDebugMode) debugPrint('🔌 socket connect_error: $e');
      })
      ..onError((e) {
        if (kDebugMode) debugPrint('🔌 socket error: $e');
      })
      ..onDisconnect((_) {
        if (kDebugMode) debugPrint('🔌 socket disconnected');
        for (final listener in List.of(_onDisconnect)) {
          listener();
        }
      });

    _socket = socket;
    _bindAll(socket);
    socket.connect();
  }

  /// Register a handler for a server → client event. Registering the same
  /// event twice adds a second handler; use [off] to drop one.
  ///
  /// Handlers survive reconnects — this is the whole point of routing them
  /// through the service rather than at the raw socket.
  void on(String event, void Function(dynamic data) handler) {
    _handlers.putIfAbsent(event, () => []).add(handler);
    _socket?.on(event, handler);
  }

  /// Drops a single handler, or every handler for [event] when none is given.
  void off(String event, [void Function(dynamic data)? handler]) {
    if (handler == null) {
      _handlers.remove(event);
      _socket?.off(event);
      return;
    }
    _handlers[event]?.remove(handler);
    _socket?.off(event, handler);
  }

  /// Emit a client → server event. Logs every outgoing signal in debug.
  void emit(String event, Map<String, dynamic> data) {
    if (kDebugMode) debugPrint('📡 emit  $event  $data');
    _socket?.emit(event, data);
  }

  void disconnect() {
    _closeSocket();
    // Handlers are deliberately kept: signing back in re-binds them.
  }

  void _bindAll(io.Socket socket) {
    _handlers.forEach((event, handlers) {
      for (final handler in handlers) {
        socket.on(event, handler);
      }
    });
  }

  void _closeSocket() {
    _socket?.dispose();
    _socket = null;
  }
}
