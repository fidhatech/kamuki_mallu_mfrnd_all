import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/data/repositories/withdrawal_repository.dart';

/// Covers the repository call the new Add Payout Method screen drives —
/// no widget pump needed, mirrors topup_razorpay_flow_test.dart's style.
void main() {
  group('WithdrawalRepository.addMethod', () {
    test('POSTs type and details, parses the created method', () async {
      final requests = <http.Request>[];
      final api = ApiClient(
        httpClient: MockClient((request) async {
          requests.add(request);
          return http.Response(
            jsonEncode({
              'id': 'm1',
              'type': 'upi',
              'label': 'creator@okhdfcbank',
              'verified': true,
              'isDefault': true,
            }),
            200,
          );
        }),
      );

      final method = await WithdrawalRepository(api).addMethod(
        type: 'upi',
        details: {'vpa': 'creator@okhdfcbank'},
      );

      expect(requests, hasLength(1));
      expect(requests.single.method, 'POST');
      expect(requests.single.url.path, '/api/provider/me/payout-methods');
      expect(jsonDecode(requests.single.body),
          {'type': 'upi', 'vpa': 'creator@okhdfcbank'});
      expect(method.verified, isTrue);
      expect(method.isDefault, isTrue);
      expect(method.label, 'creator@okhdfcbank');
    });

    test('sends bank_account details flattened alongside type', () async {
      final requests = <http.Request>[];
      final api = ApiClient(
        httpClient: MockClient((request) async {
          requests.add(request);
          return http.Response(
            jsonEncode({
              'id': 'm2',
              'type': 'bank_account',
              'label': '•••• 6789',
              'verified': true,
              'isDefault': false
            }),
            200,
          );
        }),
      );

      await WithdrawalRepository(api).addMethod(
        type: 'bank_account',
        details: {
          'accountHolderName': 'A Creator',
          'ifsc': 'HDFC0000123',
          'accountNumber': '000123456789'
        },
      );

      expect(
        jsonDecode(requests.single.body),
        {
          'type': 'bank_account',
          'accountHolderName': 'A Creator',
          'ifsc': 'HDFC0000123',
          'accountNumber': '000123456789',
        },
      );
    });
  });
}
