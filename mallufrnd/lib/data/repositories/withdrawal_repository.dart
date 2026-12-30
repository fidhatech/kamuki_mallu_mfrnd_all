import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../models/paginated.dart';
import '../models/withdrawal_model.dart';

/// Creator payouts — written against the **proposed** contract in
/// `BACKEND_REQUIREMENTS.md` (Gap 1). Nothing here exists server-side today,
/// which is why every entry point is behind [AppConfig.withdrawalsEnabled].
///
/// Keeping the repository real rather than stubbed means the day the routes
/// land, the only change is the flag.
class WithdrawalRepository {
  WithdrawalRepository(this._api);

  final ApiClient _api;

  /// The rules the payout form validates against — minimum, conversion rate,
  /// fee — read from the server so they never drift from a client constant.
  Future<WithdrawalPolicy> policy() async {
    if (!AppConfig.withdrawalsEnabled) {
      return const WithdrawalPolicy(available: false);
    }
    final json = await _api.get('${ApiConstants.withdrawals}/policy');
    return WithdrawalPolicy.fromJson(json);
  }

  Future<List<PayoutMethod>> methods() async {
    if (!AppConfig.withdrawalsEnabled) return const [];
    final json = await _api.get(ApiConstants.withdrawalMethods);
    return ((json['methods'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) =>
            PayoutMethod.fromJson(e.map((k, v) => MapEntry(k.toString(), v))))
        .toList();
  }

  Future<PayoutMethod> addMethod({
    required String type,
    required Map<String, dynamic> details,
  }) async {
    final json = await _api.post(
      ApiConstants.withdrawalMethods,
      body: {'type': type, ...details},
    );
    return PayoutMethod.fromJson(json);
  }

  /// Debits the credits up front and holds them against the request, so a
  /// creator cannot spend the same balance twice while a payout is pending.
  /// A rejected request returns them.
  Future<WithdrawalRequest> request({
    required int credits,
    required String payoutMethodId,
  }) async {
    final json = await _api.post(ApiConstants.withdrawals, body: {
      'credits': credits,
      'payoutMethodId': payoutMethodId,
    });
    return WithdrawalRequest.fromJson(json);
  }

  Future<Paginated<WithdrawalRequest>> history({String? cursor}) async {
    if (!AppConfig.withdrawalsEnabled) {
      return Paginated.empty<WithdrawalRequest>();
    }
    final json = await _api.get(
      ApiConstants.withdrawals,
      query: {'cursor': cursor, 'limit': AppConfig.pageSize},
    );
    return Paginated.fromJson(
        json, 'withdrawals', WithdrawalRequest.fromJson);
  }
}
