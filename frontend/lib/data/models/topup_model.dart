/// A purchasable bundle of credits.
class TopupPackage {
  const TopupPackage({
    required this.id,
    required this.credits,
    required this.amountMinor,
    required this.currency,
    int? regularAmountMinor,
    this.customPrice = false,
  }) : regularAmountMinor = regularAmountMinor ?? amountMinor;

  final String id;
  final int credits;

  /// The smallest currency unit — 9900 is ₹99.00. Divide by 100 only for
  /// display; money is never stored as a float.
  final int amountMinor;

  final String currency;

  /// What these coins would cost at the platform's base rate. Above
  /// [amountMinor] when an admin priced this pack as a deal; equal otherwise
  /// (and on older backends that don't send it).
  final int regularAmountMinor;

  /// True when an admin set this pack's price rather than the base rate.
  final bool customPrice;

  /// A deal only when it's actually cheaper — a custom price above the base
  /// rate is just a price, not something to strike through.
  bool get isDeal => regularAmountMinor > amountMinor;

  /// Whole percent saved against the base rate, rounded down so the badge
  /// never promises more than the pack gives.
  int get percentOff => isDeal ? ((regularAmountMinor - amountMinor) * 100) ~/ regularAmountMinor : 0;

  String get priceLabel => _format(amountMinor);

  /// The base-rate price, for the struck-through figure beside a deal.
  String get regularPriceLabel => _format(regularAmountMinor);

  String _format(int value) {
    final symbol = _symbols[currency] ?? '$currency ';
    final major = value ~/ 100;
    final minor = (value % 100).toString().padLeft(2, '0');
    return minor == '00' ? '$symbol$major' : '$symbol$major.$minor';
  }

  /// Credits per unit of currency — lets the UI badge the best-value bundle
  /// without the user doing arithmetic in their head.
  double get creditsPerMinor => amountMinor == 0 ? 0 : credits / amountMinor;

  static const Map<String, String> _symbols = {
    'INR': '₹',
    'USD': '\$',
    'EUR': '€',
    'GBP': '£',
  };

  factory TopupPackage.fromJson(Map<String, dynamic> json) => TopupPackage(
        id: (json['id'] ?? '').toString(),
        credits: (json['credits'] as num?)?.toInt() ?? 0,
        amountMinor: (json['amountMinor'] as num?)?.toInt() ?? 0,
        currency: (json['currency'] ?? 'INR').toString(),
        regularAmountMinor: (json['regularAmountMinor'] as num?)?.toInt(),
        customPrice: json['customPrice'] == true,
      );
}

/// What the payment SDK needs to open checkout, fetched fresh before every purchase —
/// never cached across a session — so an admin flipping test/live in the console takes
/// effect on the very next top-up with no app rebuild.
class TopupConfig {
  const TopupConfig({required this.provider, this.mode, this.keyId});

  final String provider;

  /// `test` or `live`. Null for a provider (like `dev`) with no such concept.
  final String? mode;

  /// Razorpay's public key id — safe to use directly with Checkout.
  final String? keyId;

  bool get isRazorpay => provider == 'razorpay';

  factory TopupConfig.fromJson(Map<String, dynamic> json) => TopupConfig(
        provider: (json['provider'] ?? 'dev').toString(),
        mode: json['mode']?.toString(),
        keyId: json['keyId']?.toString(),
      );
}

/// The order created before the payment SDK runs.
///
/// **Nothing is credited when this is created.** Credits arrive only when the
/// payment provider calls the backend's webhook, which may land before or
/// after the SDK's own success callback — so the app polls the wallet rather
/// than trusting either one.
class TopupOrder {
  const TopupOrder({
    required this.id,
    required this.packageId,
    required this.credits,
    required this.amountMinor,
    required this.currency,
    required this.status,
    this.providerOrderId,
    this.provider,
    this.createdAt,
  });

  final String id;
  final String packageId;
  final int credits;
  final int amountMinor;
  final String currency;

  /// `created` · `paid` · `failed`.
  final String status;

  /// Handed to the payment SDK.
  final String? providerOrderId;

  /// `dev` means no money moves and the route is disabled in production.
  final String? provider;

  final DateTime? createdAt;

  bool get isDevProvider => provider == 'dev';

  factory TopupOrder.fromJson(Map<String, dynamic> json) {
    final order = json['order'] is Map
        ? (json['order'] as Map).map((k, v) => MapEntry(k.toString(), v))
        : json;
    return TopupOrder(
      id: (order['id'] ?? '').toString(),
      packageId: (order['packageId'] ?? '').toString(),
      credits: (order['credits'] as num?)?.toInt() ?? 0,
      amountMinor: (order['amountMinor'] as num?)?.toInt() ?? 0,
      currency: (order['currency'] ?? 'INR').toString(),
      status: (order['status'] ?? 'created').toString(),
      providerOrderId: order['providerOrderId']?.toString() ??
          json['providerOrderId']?.toString(),
      provider: json['provider']?.toString() ?? order['provider']?.toString(),
      createdAt: DateTime.tryParse((order['createdAt'] ?? '').toString()),
    );
  }
}
