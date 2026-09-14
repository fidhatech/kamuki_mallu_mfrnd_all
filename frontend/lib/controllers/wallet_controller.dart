import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../data/models/wallet_model.dart';
import '../data/repositories/wallet_repository.dart';

/// Holds the user's wallet balance + recent ledger. The balance is also
/// updated live during a call from `call:billing-tick` (see CallController),
/// so the Wallet tab and any in-call chip stay in sync.
class WalletController extends GetxController {
  WalletController(this._repo);

  final WalletRepository _repo;

  final RxInt balance = 0.obs;
  final RxList<WalletTransaction> transactions = <WalletTransaction>[].obs;
  final RxBool loading = false.obs;
  final RxnString error = RxnString();

  Future<void> load() async {
    loading.value = true;
    error.value = null;
    try {
      final wallet = await _repo.getWallet();
      balance.value = wallet.balance;
      transactions.assignAll(wallet.transactions);
    } on ApiException catch (e) {
      // 404 = account has no wallet (admin). Treat as empty rather than error.
      if (e.statusCode == 404) {
        balance.value = 0;
        transactions.clear();
      } else {
        error.value = e.message;
      }
    } finally {
      loading.value = false;
    }
  }

  /// Live update from a billing tick — authoritative caller balance mid-call.
  void updateBalance(int newBalance) => balance.value = newBalance;
}
