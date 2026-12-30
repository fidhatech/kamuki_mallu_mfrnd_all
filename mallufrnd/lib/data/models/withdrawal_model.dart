/// Creator payouts, backed by RazorpayX Payouts (or a manual admin transfer)
/// on the server. There is no separate "approve" step — an admin action
/// sends the request straight to the provider, which is why `processing`
/// exists between `pending` and a terminal state instead of an `approved`
/// that used to sit there.
enum WithdrawalStatus {
  pending,
  processing,
  paid,
  rejected,
  failed,
  cancelled,
  unknown,
}

WithdrawalStatus withdrawalStatusFrom(String? raw) {
  switch (raw) {
    case 'pending':
      return WithdrawalStatus.pending;
    case 'processing':
      return WithdrawalStatus.processing;
    case 'paid':
      return WithdrawalStatus.paid;
    case 'rejected':
      return WithdrawalStatus.rejected;
    case 'failed':
      return WithdrawalStatus.failed;
    case 'cancelled':
      return WithdrawalStatus.cancelled;
    default:
      return WithdrawalStatus.unknown;
  }
}

/// Where the money goes. A creator can register more than one and pick a
/// default; admin verifies it before the first payout.
class PayoutMethod {
  const PayoutMethod({
    required this.id,
    required this.type,
    required this.label,
    this.verified = false,
    this.isDefault = false,
  });

  final String id;

  /// `bank_account` · `upi`.
  final String type;

  /// Masked for display — "•••• 4821" or "name@bank". The app never holds a
  /// full account number after submission.
  final String label;

  final bool verified;
  final bool isDefault;

  factory PayoutMethod.fromJson(Map<String, dynamic> json) => PayoutMethod(
        id: (json['id'] ?? '').toString(),
        type: (json['type'] ?? 'bank_account').toString(),
        label: (json['label'] ?? '').toString(),
        verified: json['verified'] == true,
        isDefault: json['isDefault'] == true,
      );
}

/// One payout request against the creator's credit balance.
class WithdrawalRequest {
  const WithdrawalRequest({
    required this.id,
    required this.credits,
    required this.amountMinor,
    required this.currency,
    required this.status,
    this.payoutMethodLabel,
    this.rejectionReason,
    this.requestedAt,
    this.settledAt,
  });

  final String id;

  /// Credits debited from the creator's wallet when the request is made —
  /// held, not spent, until the admin settles or rejects it.
  final int credits;

  /// What those credits are worth in real money at the platform's conversion
  /// rate, in the smallest currency unit.
  final int amountMinor;

  final String currency;
  final WithdrawalStatus status;
  final String? payoutMethodLabel;
  final String? rejectionReason;
  final DateTime? requestedAt;
  final DateTime? settledAt;

  /// A rejected or failed payout returns the credits to the wallet; that is
  /// the whole reason the request debits up front rather than at settlement.
  bool get isTerminal =>
      status == WithdrawalStatus.paid ||
      status == WithdrawalStatus.rejected ||
      status == WithdrawalStatus.failed ||
      status == WithdrawalStatus.cancelled;

  String get amountLabel {
    final symbol = currency == 'INR' ? '₹' : '$currency ';
    final major = amountMinor ~/ 100;
    final minor = (amountMinor % 100).toString().padLeft(2, '0');
    return minor == '00' ? '$symbol$major' : '$symbol$major.$minor';
  }

  factory WithdrawalRequest.fromJson(Map<String, dynamic> json) =>
      WithdrawalRequest(
        id: (json['id'] ?? '').toString(),
        credits: (json['credits'] as num?)?.toInt() ?? 0,
        amountMinor: (json['amountMinor'] as num?)?.toInt() ?? 0,
        currency: (json['currency'] ?? 'INR').toString(),
        status: withdrawalStatusFrom(json['status']?.toString()),
        payoutMethodLabel: json['payoutMethodLabel']?.toString(),
        rejectionReason: json['rejectionReason']?.toString(),
        requestedAt: DateTime.tryParse((json['requestedAt'] ?? '').toString()),
        settledAt: DateTime.tryParse((json['settledAt'] ?? '').toString()),
      );
}

/// The rules the payout screen needs before it can validate anything, so the
/// numbers come from the server rather than from a constant that drifts.
class WithdrawalPolicy {
  const WithdrawalPolicy({
    this.minimumCredits = 0,
    this.creditToMinor = 0,
    this.rateCredits = 1,
    this.rateAmountMinor = 0,
    this.currency = 'INR',
    this.feePercent = 0,
    this.available = false,
  });

  /// Smallest payout the platform will process.
  final int minimumCredits;

  /// How many minor currency units one credit converts to.
  final int creditToMinor;

  /// The payout rate: [rateAmountMinor] paise for every [rateCredits] coins
  /// ("1200 coins = ₹50"). Bulk rates aren't whole paise per coin, so the
  /// preview must use this, not the rounded [creditToMinor].
  final int rateCredits;
  final int rateAmountMinor;

  /// Rupee value of [credits] coins at the rate, to the paisa (as the server does).
  int grossMinorFor(int credits) => (credits * rateAmountMinor / rateCredits).round();

  final String currency;

  /// The platform's fee, as a percent of each withdrawal's value.
  final double feePercent;

  /// False while the feature is switched off platform-wide.
  final bool available;

  /// Fee in paise on a withdrawal of [credits] — mirrors the backend's rounding.
  int feeMinorFor(int credits) => (grossMinorFor(credits) * feePercent / 100).round();

  int payoutMinorFor(int credits) =>
      (grossMinorFor(credits) - feeMinorFor(credits)).clamp(0, 1 << 62);

  factory WithdrawalPolicy.fromJson(Map<String, dynamic> json) =>
      WithdrawalPolicy(
        minimumCredits: (json['minimumCredits'] as num?)?.toInt() ?? 0,
        creditToMinor: (json['creditToMinor'] as num?)?.toInt() ?? 0,
        // An older server sends only creditToMinor: that is "1 coin = N paise".
        rateCredits: ((json['payoutRate'] as Map?)?['credits'] as num?)?.toInt() ?? 1,
        rateAmountMinor: ((json['payoutRate'] as Map?)?['amountMinor'] as num?)?.toInt() ??
            (json['creditToMinor'] as num?)?.toInt() ?? 0,
        currency: (json['currency'] ?? 'INR').toString(),
        feePercent: (json['feePercent'] as num?)?.toDouble() ?? 0,
        available: json['available'] == true,
      );
}
