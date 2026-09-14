import 'dart:async';

import 'package:get/get.dart';

import '../core/config/app_config.dart';
import '../core/network/api_exception.dart';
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
  })  : _repo = repository,
        _wallet = wallet;

  final WalletRepository _repo;
  final WalletController _wallet;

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

  /// Creates the order, then hands off to the payment SDK. Today there is no
  /// real gateway, so [onPay] is where a Razorpay/Stripe call will slot in —
  /// everything either side of it is already correct.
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

      final paid = onPay == null ? true : await onPay(created);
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
        stage.value = TopupStage.slow;
      }
    });
  }

  /// Manual "check again" from the slow state.
  Future<void> recheck() async {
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
