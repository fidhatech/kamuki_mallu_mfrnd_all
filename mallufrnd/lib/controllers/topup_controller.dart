import 'dart:async';

import 'package:get/get.dart';

import '../core/config/app_config.dart';
import '../core/constants/app_branding.dart';
import '../core/network/api_exception.dart';
import '../core/payment/razorpay_checkout_service.dart';
import '../data/models/topup_model.dart';
import '../data/repositories/wallet_repository.dart';
import 'wallet_controller.dart';

/// Where a top-up stands, from the app's point of view.
enum TopupStage {
  /// Browsing packages.
  idle,

  /// The order exists and the payment SDK would be running.
  paying,

  /// Payment reported success; we are polling the wallet for the webhook.
  settling,

  /// The balance moved. Done.
  credited,

  /// The webhook has not landed within the poll window. Not a failure — the
  /// credits may still arrive — so the copy says "taking a while", not
  /// "payment failed".
  slow,

  failed,
}

/// Buying credits.
///
/// The one thing this flow must not do is trust the payment SDK's callback as
/// proof of credit. **Nothing is credited when the order is created**; credits
/// arrive when the payment provider calls the backend's webhook, which can
/// land a moment before *or* after the SDK reports success. So the app polls
/// `GET /api/wallet` until the balance actually moves.
class TopupController extends GetxController {
  TopupController({
    required WalletRepository repository,
    required WalletController wallet,
    RazorpayCheckoutService? checkout,
    Duration syncRetryDelay = AppConfig.topupSyncRetryDelay,
  })  : _repo = repository,
        _wallet = wallet,
        _checkout = checkout ?? RazorpayCheckoutService(),
        _syncRetryDelay = syncRetryDelay;

  final WalletRepository _repo;
  final WalletController _wallet;
  final RazorpayCheckoutService _checkout;
  final Duration _syncRetryDelay;

  final RxList<TopupPackage> packages = <TopupPackage>[].obs;
  final RxBool loading = false.obs;
  final RxnString error = RxnString();

  final Rx<TopupStage> stage = TopupStage.idle.obs;
  final Rxn<TopupOrder> order = Rxn<TopupOrder>();
  final RxnString selectedPackageId = RxnString();

  /// `dev` moves no money and is disabled entirely in production. The screen
  /// says so plainly rather than pretending a purchase happened.
  final RxString provider = 'dev'.obs;

  bool get isDevProvider => provider.value == 'dev';

  /// The bundle with the most credits per unit of currency — badged so the
  /// user does not have to do the arithmetic.
  TopupPackage? get bestValue {
    if (packages.isEmpty) return null;
    return packages.reduce(
      (a, b) => b.creditsPerMinor > a.creditsPerMinor ? b : a,
    );
  }

  Timer? _pollTimer;
  int _balanceBeforeOrder = 0;

  // The first fetch belongs in onReady, not onInit: onInit runs synchronously
  // inside the build phase, and the `loading = true` below it would mark a
  // listening Obx dirty mid-build — which Flutter refuses, leaving the screen
  // black. onReady is GetX's post-frame hook and exists for exactly this.
  @override
  void onReady() {
    super.onReady();
    loadPackages();
  }

  @override
  void onClose() {
    _pollTimer?.cancel();
    _checkout.dispose();
    super.onClose();
  }

  Future<void> loadPackages() async {
    loading.value = true;
    error.value = null;
    try {
      final list = await _repo.packages();
      packages.assignAll(list);
      provider.value = await _repo.provider();
    } on ApiException catch (e) {
      error.value = e.message;
    } finally {
      loading.value = false;
    }
  }

  /// Creates the order, then hands off to the payment SDK. [onPay] defaults to
  /// [_defaultOnPay], which picks Razorpay Checkout or a no-op based on the
  /// active provider — pass it explicitly only for tests.
  Future<void> purchase(
    TopupPackage package, {
    Future<bool> Function(TopupOrder order)? onPay,
  }) async {
    selectedPackageId.value = package.id;
    error.value = null;
    stage.value = TopupStage.paying;
    _balanceBeforeOrder = _wallet.balance.value;

    try {
      final created = await _repo.createOrder(package.id);
      order.value = created;

      final paid = await (onPay ?? _defaultOnPay)(created);
      if (!paid) {
        stage.value = TopupStage.idle;
        return;
      }
      await _awaitCredit();
    } on ApiException catch (e) {
      error.value = e.message;
      stage.value = TopupStage.failed;
    }
  }

  Future<bool> _defaultOnPay(TopupOrder created) {
    if (provider.value == 'razorpay') return _payWithRazorpay(created);
    // dev (or any provider with no real checkout step) — the webhook/seed path alone
    // credits the wallet, so there is nothing for the client to do here.
    return Future.value(true);
  }

  /// Opens Razorpay Checkout, then best-effort verifies the payment with the backend so
  /// the balance can move before the poll window even starts.
  ///
  /// A verify failure is deliberately swallowed rather than surfaced as a purchase
  /// failure: the webhook is the ultimate source of truth (same guarantee the `dev`
  /// provider already relied on), so a flaky network call to `/topup/verify` must never
  /// tell the user their successful payment failed. Returning `true` here only means
  /// "proceed to polling for the credit", not "credited".
  Future<bool> _payWithRazorpay(TopupOrder created) async {
    final providerOrderId = created.providerOrderId;
    if (providerOrderId == null || providerOrderId.isEmpty) {
      error.value = 'This order has no payment session. Please try again.';
      return false;
    }

    final String keyId;
    try {
      final config = await _repo.topupConfig();
      keyId = config.keyId ?? '';
    } on ApiException catch (e) {
      error.value = e.message;
      return false;
    }
    if (keyId.isEmpty) {
      error.value = 'Payments are temporarily unavailable. Please try again shortly.';
      return false;
    }

    final result = await _checkout.open(
      keyId: keyId,
      providerOrderId: providerOrderId,
      amountMinor: created.amountMinor,
      currency: created.currency,
      name: AppBranding.appName,
      description: '${created.credits} coins',
    );

    if (!result.success) {
      // Checkout's word is not final: paying in a UPI app and coming back often reports a
      // failure or cancel for a payment Razorpay actually captured. Ask the backend, which
      // asks Razorpay, before telling the user anything failed.
      if (await _paidAfterAll(created)) return true;
      error.value = result.errorMessage ?? 'Payment was not completed.';
      return false;
    }

    try {
      await _repo.verifyPayment(
        orderId: created.id,
        paymentId: result.paymentId!,
        signature: result.signature!,
      );
    } on ApiException {
      // Ignored — see doc comment above. _awaitCredit() below still catches the credit
      // once the webhook lands, even if this fast path failed for any reason.
    }

    return true;
  }

  /// Whether the backend finds [created] paid at Razorpay despite Checkout reporting a
  /// failure. Shows the "confirming" screen while it looks, and gives a late capture a few
  /// seconds to land.
  Future<bool> _paidAfterAll(TopupOrder created) async {
    stage.value = TopupStage.settling;
    for (var attempt = 0; attempt < AppConfig.topupSyncAttempts; attempt++) {
      if (attempt > 0) await Future<void>.delayed(_syncRetryDelay);
      if (isClosed) return false;
      if (await _syncPaid(created.id)) return true;
    }
    stage.value = TopupStage.paying;
    return false;
  }

  /// One sync call; a network error just counts as "not paid yet".
  Future<bool> _syncPaid(String orderId) async {
    try {
      return (await _repo.syncOrder(orderId)).status == 'paid';
    } on ApiException {
      return false;
    }
  }

  /// Polls the wallet until the balance moves or the window closes. A few
  /// polls over ~10 seconds, then a "this is taking a while" state — the
  /// user's screen is never blocked indefinitely.
  Future<void> _awaitCredit() async {
    stage.value = TopupStage.settling;
    final deadline = DateTime.now().add(AppConfig.topupPollWindow);

    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(AppConfig.topupPollInterval, (timer) async {
      await _wallet.load();
      if (_wallet.balance.value > _balanceBeforeOrder) {
        timer.cancel();
        stage.value = TopupStage.credited;
        return;
      }
      if (DateTime.now().isAfter(deadline)) {
        timer.cancel();
        // The webhook may be missing entirely (not set up for live mode, say) — ask
        // Razorpay directly before calling it slow.
        final current = order.value;
        if (current != null && !current.isDevProvider && await _syncPaid(current.id)) {
          await _wallet.load();
          stage.value = TopupStage.credited;
          return;
        }
        stage.value = TopupStage.slow;
      }
    });
  }

  /// Manual "check again" from the slow state.
  Future<void> recheck() async {
    final current = order.value;
    if (current != null && !current.isDevProvider) await _syncPaid(current.id);
    await _wallet.load();
    if (_wallet.balance.value > _balanceBeforeOrder) {
      stage.value = TopupStage.credited;
    }
  }

  void reset() {
    _pollTimer?.cancel();
    stage.value = TopupStage.idle;
    order.value = null;
    selectedPackageId.value = null;
    error.value = null;
  }
}
