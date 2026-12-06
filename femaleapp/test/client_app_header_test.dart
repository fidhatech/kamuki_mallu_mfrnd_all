// Kamuki, MalluFriend and M FRND HOST share one backend. A female host's
// account signs in to all three, but a male member account belongs to the app
// it was made in — so every request has to say which app is asking. A wrong id
// here would put this app's men into another app's accounts.

import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/core/constants/app_branding.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';

void main() {
  test('this build is mfrndhost', () {
    expect(AppBranding.clientAppId, 'mfrndhost');
  });

  test('every request carries X-App, signed in or not', () async {
    final seen = <String?>[];
    final api = ApiClient(
      httpClient: MockClient((request) async {
        seen.add(request.headers['X-App']);
        return http.Response(jsonEncode({'ok': true}), 200);
      }),
    );

    await api.post('/api/auth/otp/verify', body: {'code': '123456'});
    api.setAuthToken('token');
    await api.get('/api/auth/me');

    expect(seen, ['mfrndhost', 'mfrndhost']);
  });
}
