// Pull-to-refresh on the Profile tab, for both roles.
//
// The account on that screen is whatever sign-in cached, so nothing on it ever
// changes on its own: a name edited elsewhere, or a creator's own edit from the
// Studio, only lands after something asks the server again. The tab now does
// that on a pull, and redraws from the observable rather than from whatever was
// read once at build time.

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/controllers/auth_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/core/network/socket_service.dart';
import 'package:fidha_dating_app/core/storage/auth_storage.dart';
import 'package:fidha_dating_app/core/storage/challenge_storage.dart';
import 'package:fidha_dating_app/data/models/user_model.dart';
import 'package:fidha_dating_app/data/repositories/auth_repository.dart';
import 'package:fidha_dating_app/data/repositories/media_repository.dart';
import 'package:fidha_dating_app/views/home/tabs/profile_tab.dart';

/// Keeps the session in memory: the real one talks to the keychain, which does
/// not exist in a widget test.
class _MemoryAuthStorage extends AuthStorage {
  UserModel? user;
  String? token;

  @override
  Future<void> saveUser(UserModel value) async => user = value;

  @override
  Future<UserModel?> readUser() async => user;

  @override
  Future<void> writeToken(String value) async => token = value;

  @override
  Future<String?> readToken() async => token;

  @override
  Future<void> clear() async {
    user = null;
    token = null;
  }
}

class _SilentSocket extends SocketService {
  @override
  void connect(String token) {}
  @override
  void on(String event, void Function(dynamic) handler) {}
  @override
  void off(String event, [void Function(dynamic)? handler]) {}
  @override
  void emit(String event, Map<String, dynamic> data) {}
  @override
  void addConnectListener(void Function() listener) {}
  @override
  void removeConnectListener(void Function() listener) {}
}

Map<String, dynamic> _account(String name, {String role = 'user'}) => {
      'id': 'u1',
      'phone': '+919000000000',
      'name': name,
      'role': role,
    };

class _Harness {
  _Harness({this.role = 'user'});

  final String role;

  /// Bumped by the test to stand in for an edit made somewhere else.
  String serverName = 'Renamed Elsewhere';
  int meCalls = 0;

  late final ApiClient api = ApiClient(
    httpClient: MockClient((request) async {
      if (request.url.path.endsWith('/api/auth/me')) {
        meCalls++;
        return http.Response(
          jsonEncode(_account(serverName, role: role)),
          200,
        );
      }
      return http.Response(jsonEncode({}), 200);
    }),
  );

  late final AuthController auth = AuthController(
    api: api,
    repository: AuthRepository(api),
    storage: _MemoryAuthStorage(),
    challenges: ChallengeStorage(),
    socket: _SilentSocket(),
  );

  void register() {
    Get.put(MediaRepository(api));
    Get.put(auth);
    // What sign-in left behind.
    auth.user.value = UserModel.fromJson(_account('Signed In', role: role));
  }
}

Future<void> _pump(WidgetTester tester) async {
  await tester.pumpWidget(
    const GetMaterialApp(home: Scaffold(body: ProfileTab())),
  );
  await tester.pumpAndSettle();
}

Future<void> _pullDown(WidgetTester tester) async {
  await tester.fling(find.byType(ListView), const Offset(0, 320), 1000);
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => Get.testMode = true);
  tearDown(Get.reset);

  for (final role in ['user', 'service_provider']) {
    testWidgets('a $role can pull the profile to refresh it', (tester) async {
      final harness = _Harness(role: role);
      harness.register();
      await _pump(tester);

      expect(find.text('Signed In'), findsOneWidget);
      expect(harness.meCalls, 0);

      await _pullDown(tester);

      expect(harness.meCalls, 1, reason: 'the pull re-reads the account');
      expect(find.text('Renamed Elsewhere'), findsOneWidget);
      expect(find.text('Signed In'), findsNothing);
    });
  }

  testWidgets('a failed refresh keeps the account that is on screen',
      (tester) async {
    final api = ApiClient(
      httpClient: MockClient(
        (_) async => http.Response(jsonEncode({'message': 'offline'}), 500),
      ),
    );
    Get.put(MediaRepository(api));
    final auth = Get.put(
      AuthController(
        api: api,
        repository: AuthRepository(api),
        storage: _MemoryAuthStorage(),
        challenges: ChallengeStorage(),
        socket: _SilentSocket(),
      ),
    );
    auth.user.value = UserModel.fromJson(_account('Signed In'));

    await _pump(tester);
    await _pullDown(tester);

    // No banner, no blank card: a flaky network is not a reason to throw away
    // the last good copy of the account.
    expect(find.text('Signed In'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
