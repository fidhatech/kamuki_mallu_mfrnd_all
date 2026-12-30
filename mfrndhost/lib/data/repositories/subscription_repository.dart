import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/paginated.dart';
import '../models/subscription_model.dart';

/// Weekly, per-creator subscriptions paid from the wallet. Users only — a
/// creator hitting these gets `403`.
class SubscriptionRepository {
  SubscriptionRepository(this._api);

  final ApiClient _api;

  /// `POST /api/subscriptions`.
  ///
  /// `402` means not enough credits and nothing was created. `409` means one
  /// is already active — treat that as a state-sync problem, not an error:
  /// refetch and show the subscription they already have.
  Future<SubscriptionModel> subscribe(String creatorId) async {
    final json =
        await _api.post(ApiConstants.subscriptions, body: {'creatorId': creatorId});
    return SubscriptionModel.fromJson(json);
  }

  /// `GET /api/subscriptions`. Pass `activeOnly` to restrict to the ones that
  /// currently grant access.
  Future<Paginated<SubscriptionModel>> mine({
    bool activeOnly = false,
    String? cursor,
  }) async {
    final json = await _api.get(ApiConstants.subscriptions, query: {
      if (activeOnly) 'status': 'active',
      'cursor': cursor,
      'limit': AppConfig.pageSize,
    });
    return Paginated.fromJson(
        json, 'subscriptions', SubscriptionModel.fromJson);
  }

  /// `POST /api/subscriptions/{id}/cancel` — idempotent.
  ///
  /// **There is no refund and no immediate loss of access**: `active` stays
  /// true until `expiresAt`. The confirmation dialog has to say so, because
  /// users cancel expecting either a refund or an instant cut-off and neither
  /// happens.
  Future<SubscriptionModel> cancel(String id) async {
    final json = await _api.post(ApiConstants.subscriptionCancel(id));
    return SubscriptionModel.fromJson(json);
  }

  /// `POST /api/subscriptions/{id}/renew` — charges **today's** price, not
  /// the original snapshot; a renewal is a fresh purchase. Renewing early
  /// extends from the current `expiresAt`, so nothing paid for is lost.
  Future<SubscriptionModel> renew(String id) async {
    final json = await _api.post(ApiConstants.subscriptionRenew(id));
    return SubscriptionModel.fromJson(json);
  }
}
