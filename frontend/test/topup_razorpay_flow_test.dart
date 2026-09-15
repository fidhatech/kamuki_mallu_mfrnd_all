import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:fidha_dating_app/controllers/topup_controller.dart';
import 'package:fidha_dating_app/controllers/wallet_controller.dart';
import 'package:fidha_dating_app/core/network/api_client.dart';
import 'package:fidha_dating_app/data/models/topup_model.dart';
import 'package:fidha_dating_app/data/repositories/wallet_repository.dart';

/// Covers the Razorpay wiring that does NOT touch the real `razorpay_flutter` plugin:
/// TopupConfig parsing, the two new WalletRepository calls, and TopupController's guard
/// clauses that must fail cleanly *before* ever constructing a real Razorpay checkout
/// (which would need a platform channel this test environment doesn't provide). The actual
/// checkout-success path is exercised by running the app, per the "no need to mount the app"
/// instruction covering only that manual step — everything up to opening Checkout is here.
void main() {
  group('TopupConfig.fromJson', () {
    test('parses provider, mode and keyId', () {
      final config = TopupConfig.fromJson({
        'provider': 'razorpay',
        'mode': 'test',
        'keyId': 'rzp_test_abc',
      });
      expect(config.provider, 'razorpay');
      expect(config.mode, 'test');
      expect(config.keyId, 'rzp_test_abc');
      expect(config.isRazorpay, isTrue);
    });

    test('defaults provider to dev and leaves mode/keyId null', () {
      final config = TopupConfig.fromJson(const {});
      expect(config.provider, 'dev');
      expect(config.mode, isNull);
      expect(config.keyId, isNull);
      expect(config.isRazorpay, isFalse);
    });
  });

  group('WalletRepository — new razorpay endpoints', () {
    test('topupConfig() GETs /api/wallet/topup/config and parses the result', () async {
      final requests = <http.Request>[];
      final api = ApiClient(
        httpClient: MockClient((request) async {
          requests.add(request as http.Request);
          return http.Response(
            jsonEncode({'provider': 'razorpay', 'mode': 'live', 'keyId': 'rzp_live_x'}),
            200,
          );
        }),
      );

      final config = await WalletRepository(api).topupConfig();

      expect(requests, hasLength(1));
      expect(requests.single.method, 'GET');
      expect(requests.single.url.path, '/api/wallet/topup/config');
      expect(config.mode, 'live');
      expect(config.keyId, 'rzp_live_x');
    });

    test('verifyPayment() POSTs orderId/paymentId/signature verbatim', () async {
      final requests = <http.Request>[];
      final api = ApiClient(
        httpClient: MockClient((request) async {
          requests.add(request as http.Request);
          return http.Response(jsonEncode({'credited': true, 'order': {}}), 200);
        }),
      );

      await WalletRepository(api).verifyPayment(
        orderId: 'o1',
        paymentId: 'p1',
        signature: 's1',
      );

      expect(requests, hasLength(1));
      expect(requests.single.method, 'POST');
      expect(requests.single.url.path, '/api/wallet/topup/verify');
      expect(
        jsonDecode(requests.single.body),
        {'orderId': 'o1', 'paymentId': 'p1', 'signature': 's1'},
      );
    });
  });

  group('TopupController — razorpay guard clauses', () {
    setUp(() => Get.testMode = true);
    tearDown(Get.reset);

    const starterPackageJson = {
      'id': 'starter',
      'credits': 100,
      'amountMinor': 9900,
      'currency': 'INR',
    };

    TopupController buildController(
      http.Response Function(http.Request) respond,
    ) {
      final api = ApiClient(httpClient: MockClient((request) async => respond(request)));
      final repo = WalletRepository(api);
      final wallet = Get.put(WalletController(repo));
      return Get.put(TopupController(repository: repo, wallet: wallet));
    }

    http.Response ok(Map<String, dynamic> body) => http.Response(jsonEncode(body), 200);

    test('never opens checkout when the created order has no providerOrderId', () async {
      final controller = buildController((request) {
        final path = request.url.path;
        if (path.endsWith('/topup/packages')) {
          return ok({'provider': 'razorpay', 'packages': [starterPackageJson]});
        }
        if (path.endsWith('/topup/order')) {
          return ok({
            ...starterPackageJson,
            'id': 'order-1',
            'packageId': 'starter',
            'status': 'created',
            'provider': 'razorpay',
            'providerOrderId': null,
          });
        }
        return ok(const {});
      });

      await controller.loadPackages();
      expect(controller.provider.value, 'razorpay');

      await controller.purchase(controller.packages.first);

      expect(controller.stage.value, TopupStage.idle);
      expect(controller.error.value, contains('no payment session'));
    });

    test('fails cleanly, without opening checkout, when /topup/config errors', () async {
      final controller = buildController((request) {
        final path = request.url.path;
        if (path.endsWith('/topup/packages')) {
          return ok({'provider': 'razorpay', 'packages': [starterPackageJson]});
        }
        if (path.endsWith('/topup/order')) {
          return ok({
            ...starterPackageJson,
            'id': 'order-1',
            'packageId': 'starter',
            'status': 'created',
            'provider': 'razorpay',
            'providerOrderId': 'rzp_order_1',
          });
        }
        if (path.endsWith('/topup/config')) {
          return http.Response(
            jsonEncode({
              'error': {'message': 'no key configured for this mode'},
            }),
            503,
          );
        }
        return ok(const {});
      });

      await controller.loadPackages();
      await controller.purchase(controller.packages.first);

      expect(controller.stage.value, TopupStage.idle);
      expect(controller.error.value, 'no key configured for this mode');
    });

    test('refuses to proceed when the config response has no key id', () async {
      final controller = buildController((request) {
        final path = request.url.path;
        if (path.endsWith('/topup/packages')) {
          return ok({'provider': 'razorpay', 'packages': [starterPackageJson]});
        }
        if (path.endsWith('/topup/order')) {
          return ok({
            ...starterPackageJson,
            'id': 'order-1',
            'packageId': 'starter',
            'status': 'created',
            'provider': 'razorpay',
            'providerOrderId': 'rzp_order_1',
          });
        }
        if (path.endsWith('/topup/config')) {
          return ok({'provider': 'razorpay', 'mode': 'test', 'keyId': null});
        }
        return ok(const {});
      });

      await controller.loadPackages();
      await controller.purchase(controller.packages.first);

      expect(controller.stage.value, TopupStage.idle);
      expect(controller.error.value, contains('temporarily unavailable'));
    });

    test('the dev provider never fetches config or blocks on it', () async {
      var configCalls = 0;
      final controller = buildController((request) {
        final path = request.url.path;
        if (path.endsWith('/topup/packages')) {
          return ok({'provider': 'dev', 'packages': [starterPackageJson]});
        }
        if (path.endsWith('/topup/order')) {
          return ok({
            ...starterPackageJson,
            'id': 'order-1',
            'packageId': 'starter',
            'status': 'created',
            'provider': 'dev',
            'providerOrderId': 'dev_order-1',
          });
        }
        if (path.endsWith('/topup/config')) configCalls++;
        return ok(const {});
      });

      await controller.loadPackages();
      await controller.purchase(controller.packages.first);

      expect(configCalls, 0);
      // Past "idle", into the polling stage — no error, no checkout needed.
      expect(controller.stage.value, TopupStage.settling);
      expect(controller.error.value, isNull);
    });
  });
}
