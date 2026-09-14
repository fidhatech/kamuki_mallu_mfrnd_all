import 'package:get/get.dart';

import '../core/config/app_config.dart';
import '../core/network/api_exception.dart';
import '../data/models/withdrawal_model.dart';
import '../data/repositories/withdrawal_repository.dart';
import 'provider_console_controller.dart';

/// Cashing out creator earnings.
///
/// **The backend has none of this yet** — `creator-profiles.md` says plainly
/// "There is no withdrawal. Credits accumulate; payouts are a later phase."
/// The whole flow is built and wired against the contract proposed in
/// `BACKEND_REQUIREMENTS.md`, and [AppConfig.withdrawalsEnabled] decides
/// whether the user sees the working screen or an honest "not available yet".
///
/// Building it this way rather than stubbing it means the day the routes land
/// the change is one boolean, and in the meantime nobody ships a button with
/// nothing behind it.
class WithdrawalController extends GetxController {
  WithdrawalController({
    required WithdrawalRepository repository,
    required ProviderConsoleController console,
  })  : _repo = repository,
        _console = console;

  final WithdrawalRepository _repo;
  final ProviderConsoleController _console;

  final Rx<WithdrawalPolicy> policy = const WithdrawalPolicy().obs;
  final RxList<PayoutMethod> methods = <PayoutMethod>[].obs;
  final RxList<WithdrawalRequest> history = <WithdrawalRequest>[].obs;

  final RxBool loading = false.obs;
  final RxBool submitting = false.obs;
  final RxnString error = RxnString();

  /// How many credits the creator wants out, as typed.
  final RxInt amountCredits = 0.obs;
  final RxnString selectedMethodId = RxnString();

  bool get available => AppConfig.withdrawalsEnabled && policy.value.available;

  /// The creator's spendable balance, straight from the earnings endpoint —
  /// lower than all-time earnings whenever they have spent anything.
  int get balance => _console.earnings.value.balance;

  /// A pending request already holds its credits, so they must not be
  /// offered again.
  int get held => history
      .where((w) => w.status == WithdrawalStatus.pending ||
          w.status == WithdrawalStatus.approved)
      .fold<int>(0, (sum, w) => sum + w.credits);

  int get withdrawable => (balance - held).clamp(0, 1 << 62);

  /// Null when the amount is valid, otherwise the reason it is not — checked
  /// against server-supplied policy rather than a client constant.
  String? get validationError {
    final amount = amountCredits.value;
    if (amount <= 0) return null; // nothing typed yet: no error, just disabled
    if (amount > withdrawable) {
      return 'You can withdraw up to $withdrawable credits right now.';
    }
    if (amount < policy.value.minimumCredits) {
      return 'The minimum withdrawal is ${policy.value.minimumCredits} credits.';
    }
    if (selectedMethodId.value == null) {
      return 'Choose where the money should go.';
    }
    return null;
  }

  bool get canSubmit =>
      available &&
      amountCredits.value > 0 &&
      validationError == null &&
      !submitting.value;

  /// What the creator actually receives, after the platform fee.
  int get payoutMinor => policy.value.payoutMinorFor(amountCredits.value);

  // The first fetch belongs in onReady, not onInit: onInit runs synchronously
  // inside the build phase, and the `loading = true` below it would mark a
  // listening Obx dirty mid-build — which Flutter refuses, leaving the screen
  // black. onReady is GetX's post-frame hook and exists for exactly this.
  @override
  void onReady() {
    super.onReady();
    load();
  }

  Future<void> load() async {
    if (!AppConfig.withdrawalsEnabled) return;
    loading.value = true;
    error.value = null;
    try {
      policy.value = await _repo.policy();
      methods.assignAll(await _repo.methods());
      selectedMethodId.value ??= methods
          .firstWhereOrNull((m) => m.isDefault && m.verified)
          ?.id;
      final page = await _repo.history();
      history.assignAll(page.items);
    } on ApiException catch (e) {
      error.value = e.message;
    } finally {
      loading.value = false;
    }
  }

  void setAmount(int credits) => amountCredits.value = credits;

  void selectMethod(String id) => selectedMethodId.value = id;

  /// Requests a payout. The credits are debited and **held** immediately, so
  /// a creator cannot promise the same balance to two requests; a rejection
  /// returns them.
  Future<String?> submit() async {
    if (!canSubmit) return validationError;
    submitting.value = true;
    try {
      final request = await _repo.request(
        credits: amountCredits.value,
        payoutMethodId: selectedMethodId.value!,
      );
      history.insert(0, request);
      amountCredits.value = 0;
      await _console.loadEarnings();
      return null;
    } on ApiException catch (e) {
      return e.message;
    } finally {
      submitting.value = false;
    }
  }

  Future<String?> addMethod({
    required String type,
    required Map<String, dynamic> details,
  }) async {
    try {
      final method = await _repo.addMethod(type: type, details: details);
      methods.add(method);
      selectedMethodId.value = method.id;
      return null;
    } on ApiException catch (e) {
      return e.message;
    }
  }
}
