/// A single wallet ledger entry from `GET /api/wallet`.
class WalletTransaction {
  const WalletTransaction({
    required this.id,
    required this.type,
    required this.amount,
    required this.balanceAfter,
    required this.reference,
    required this.createdAt,
    this.note,
  });

  /// An admin's message on a grant or removal, or the welcome bonus text.
  final String? note;

  /// One of `seed`, `topup`, `call_debit`/`call_credit`,
  /// `chat_debit`/`chat_credit`, `content_debit`/`content_credit`,
  /// `subscription_debit`/`subscription_credit` — and, once payouts exist,
  /// `withdrawal_debit`/`withdrawal_refund`.
  final String type;
  final String id;

  /// Signed integer credits — positive for credits, negative for debits.
  final int amount;
  final int balanceAfter;

  /// Optional reference (e.g. a `callId` for call debits/credits).
  final String? reference;
  final DateTime? createdAt;

  bool get isCredit => amount >= 0;

  /// Human label for the ledger row. Unknown types fall back to the raw
  /// string with its underscores softened — a new server-side transaction
  /// type should read oddly, not blankly.
  String get title {
    switch (type) {
      case 'topup':
        return 'Top up';
      case 'seed':
        return 'Bonus coins';
      case 'call_debit':
        return 'Call charge';
      case 'call_credit':
        return 'Call earnings';
      case 'chat_debit':
        return 'Chat charge';
      case 'chat_credit':
        return 'Chat earnings';
      case 'content_debit':
        return 'Post unlocked';
      case 'content_credit':
        return 'Post sale';
      case 'subscription_debit':
        return 'Subscription';
      case 'subscription_credit':
        return 'Subscriber payment';
      case 'withdrawal_debit':
        return 'Withdrawal requested';
      case 'withdrawal_refund':
        return 'Withdrawal returned';
      case 'signup_bonus':
        return 'Welcome bonus';
      case 'admin_grant':
        return 'Free coins';
      case 'admin_deduct':
        return 'Coins removed';
      default:
        return type.replaceAll('_', ' ');
    }
  }

  /// Which part of the product this row came from — drives the ledger icon.
  String get stream {
    if (type.startsWith('call')) return 'call';
    if (type.startsWith('chat')) return 'chat';
    if (type.startsWith('content')) return 'content';
    if (type.startsWith('subscription')) return 'subscription';
    if (type.startsWith('withdrawal')) return 'withdrawal';
    if (type == 'signup_bonus' || type.startsWith('admin_')) return 'bonus';
    return 'wallet';
  }

  factory WalletTransaction.fromJson(Map<String, dynamic> json) =>
      WalletTransaction(
        id: (json['id'] ?? '').toString(),
        type: (json['type'] ?? '').toString(),
        amount: (json['amount'] as num?)?.toInt() ?? 0,
        balanceAfter: (json['balanceAfter'] as num?)?.toInt() ?? 0,
        reference: json['reference']?.toString(),
        note: json['note']?.toString(),
        createdAt: DateTime.tryParse((json['createdAt'] ?? '').toString()),
      );
}

/// The wallet read: current balance + up to 20 most recent ledger entries.
class WalletModel {
  const WalletModel({required this.balance, required this.transactions});

  final int balance;
  final List<WalletTransaction> transactions;

  factory WalletModel.fromJson(Map<String, dynamic> json) => WalletModel(
        balance: (json['balance'] as num?)?.toInt() ?? 0,
        transactions: ((json['transactions'] as List?) ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(WalletTransaction.fromJson)
            .toList(),
      );

  static const empty = WalletModel(balance: 0, transactions: []);
}
