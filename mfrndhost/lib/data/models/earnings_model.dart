import 'wallet_model.dart';

/// Gross credits earned per stream, all time. The wallet [EarningsSummary]
/// balance sits lower whenever the creator has spent anything, because the
/// totals count only the credit side of the ledger.
class EarningsTotals {
  const EarningsTotals({
    this.calls = 0,
    this.chat = 0,
    this.content = 0,
    this.subscriptions = 0,
    this.total = 0,
  });

  final int calls;
  final int chat;
  final int content;
  final int subscriptions;
  final int total;

  factory EarningsTotals.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const EarningsTotals();
    return EarningsTotals(
      calls: (json['calls'] as num?)?.toInt() ?? 0,
      chat: (json['chat'] as num?)?.toInt() ?? 0,
      content: (json['content'] as num?)?.toInt() ?? 0,
      subscriptions: (json['subscriptions'] as num?)?.toInt() ?? 0,
      total: (json['total'] as num?)?.toInt() ?? 0,
    );
  }
}

/// `GET /api/provider/me/earnings`.
class EarningsSummary {
  const EarningsSummary({
    required this.balance,
    required this.totals,
    this.transactions = const [],
    this.nextCursor,
  });

  /// The wallet right now.
  final int balance;

  final EarningsTotals totals;

  /// Cursor-paginated ledger, including debits.
  final List<WalletTransaction> transactions;
  final String? nextCursor;

  static const empty = EarningsSummary(
    balance: 0,
    totals: EarningsTotals(),
  );

  factory EarningsSummary.fromJson(Map<String, dynamic> json) =>
      EarningsSummary(
        balance: (json['balance'] as num?)?.toInt() ?? 0,
        totals: EarningsTotals.fromJson(
          json['totals'] is Map
              ? (json['totals'] as Map)
                  .map((k, v) => MapEntry(k.toString(), v))
              : null,
        ),
        transactions: ((json['transactions'] as List?) ?? const [])
            .whereType<Map>()
            .map((e) => WalletTransaction.fromJson(
                e.map((k, v) => MapEntry(k.toString(), v))))
            .toList(),
        nextCursor: (json['nextCursor']?.toString().isNotEmpty ?? false)
            ? json['nextCursor'].toString()
            : null,
      );
}
