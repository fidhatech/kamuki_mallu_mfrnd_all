import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/paginated.dart';
import '../models/topup_model.dart';
import '../models/wallet_model.dart';

/// The wallet: balance at rest, the recent ledger, and buying credits.
class WalletRepository {
  WalletRepository(this._api);

  final ApiClient _api;

  /// `GET /api/wallet` — balance plus the 20 most recent ledger rows.
  ///
  /// This is the balance *at rest*. During a live call or chat session the
  /// authoritative number is the one pushed on `call:billing-tick` /
  /// `chat:session:billing-tick`, which this endpoint does not reflect
  /// mid-tick.
  Future<WalletModel> getWallet() async {
    final json = await _api.get(ApiConstants.wallet);
    return WalletModel.fromJson(json);
  }

  Future<List<TopupPackage>> packages() async {
    final json = await _api.get(ApiConstants.topupPackages);
    return ((json['packages'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) =>
            TopupPackage.fromJson(e.map((k, v) => MapEntry(k.toString(), v))))
        .toList();
  }

  /// Which payment provider the backend is configured with. `dev` moves no
  /// money and is disabled entirely in production — build against the shape,
  /// but never ship a top-up flow to real users against it.
  Future<String> provider() async {
    final json = await _api.get(ApiConstants.topupPackages);
    return (json['provider'] ?? 'dev').toString();
  }

  /// `GET /api/wallet/topup/config` — fetched fresh right before every checkout, never
  /// cached, so an admin-console test/live switch takes effect on the very next purchase.
  Future<TopupConfig> topupConfig() async {
    final json = await _api.get(ApiConstants.topupConfig);
    return TopupConfig.fromJson(json);
  }

  /// `POST /api/wallet/topup/order`.
  ///
  /// **Nothing is credited here.** Credits arrive only when the payment
  /// provider calls the backend's webhook, which can land a moment before or
  /// after the SDK's own success callback — so the caller polls
  /// [getWallet] until the balance moves rather than trusting either.
  Future<TopupOrder> createOrder(String packageId) async {
    final json = await _api
        .post(ApiConstants.topupOrder, body: {'packageId': packageId});
    return TopupOrder.fromJson(json);
  }

  /// `POST /api/wallet/topup/verify` — the fast path right after Razorpay Checkout reports
  /// success. Optional accelerant, not a replacement for the webhook: safe to call even if
  /// the webhook already landed (the backend just returns `credited: false`), and a failure
  /// here must never be read as a failed payment — the caller still falls back to polling.
  Future<void> verifyPayment({
    required String orderId,
    required String paymentId,
    required String signature,
  }) async {
    await _api.post(ApiConstants.topupVerify, body: {
      'orderId': orderId,
      'paymentId': paymentId,
      'signature': signature,
    });
  }

  /// `POST /api/wallet/topup/orders/:id/sync` — asks the backend to look the order up with
  /// Razorpay directly and credit it if the payment went through. For when Checkout reported
  /// a failure (or the webhook is late) but the money may have moved. Idempotent.
  Future<TopupOrder> syncOrder(String orderId) async {
    final json = await _api.post(ApiConstants.topupSync(orderId));
    return TopupOrder.fromJson(json);
  }

  Future<Paginated<TopupOrder>> orders({String? cursor}) async {
    final json = await _api.get(
      ApiConstants.topupOrders,
      query: {'cursor': cursor, 'limit': AppConfig.pageSize},
    );
    return Paginated.fromJson(json, 'orders', TopupOrder.fromJson);
  }
}
