import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/withdrawal_controller.dart';
import '../../core/config/app_config.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/after_build.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/withdrawal_model.dart';
import 'add_payout_method_view.dart';

/// Cashing out — the withdrawal request form, method picker, validation and
/// history, gated on [AppConfig.withdrawalsEnabled] until the whole flow has
/// been verified end to end against the live backend.
class WithdrawView extends StatefulWidget {
  const WithdrawView({super.key});

  @override
  State<WithdrawView> createState() => _WithdrawViewState();
}

class _WithdrawViewState extends State<WithdrawView> {
  final WithdrawalController _controller = Get.find<WithdrawalController>();
  final TextEditingController _amount = TextEditingController();

  @override
  void initState() {
    super.initState();
    afterBuild(_controller.load);
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  void _openAddMethod() {
    Get.to(() => const AddPayoutMethodView());
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Withdraw',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: AppConfig.withdrawalsEnabled ? _form() : const _NotAvailableYet(),
    );
  }

  Widget _form() => Obx(() {
        if (_controller.loading.value) return const LoadingState(height: 400);

        return ListView(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
          children: [
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                gradient: AppColors.auroraGradient,
                borderRadius: BorderRadius.circular(24),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Available to withdraw',
                      style: TextStyle(
                          color: Colors.white.withOpacity(0.9), fontSize: 13)),
                  const SizedBox(height: 6),
                  Text('${_controller.withdrawable} coins',
                      style: AppTextStyles.wordmark.copyWith(fontSize: 30)),
                  if (_controller.held > 0) ...[
                    const SizedBox(height: 6),
                    Text(
                      '${_controller.held} coins are held against a pending '
                      'request.',
                      style: TextStyle(
                          color: Colors.white.withOpacity(0.85), fontSize: 12),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 20),
            Text('Amount', style: AppTextStyles.label.copyWith(fontSize: 15)),
            const SizedBox(height: 10),
            TextField(
              controller: _amount,
              keyboardType: TextInputType.number,
              onChanged: (v) =>
                  _controller.setAmount(int.tryParse(v.trim()) ?? 0),
              decoration: InputDecoration(
                filled: true,
                fillColor: AppColors.surface,
                hintText: 'Minimum ${_controller.policy.value.minimumCredits}',
                suffixText: 'coins',
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(16),
                  borderSide: BorderSide.none,
                ),
              ),
            ),
            if (_controller.validationError != null) ...[
              const SizedBox(height: 8),
              Text(_controller.validationError!,
                  style:
                      AppTextStyles.caption.copyWith(color: AppColors.error)),
            ],
            // Nothing typed yet: the button is disabled, so say what unlocks it
            // rather than leave a greyed-out button with no explanation.
            if (_controller.amountCredits.value <= 0) ...[
              const SizedBox(height: 8),
              Text(
                _controller.withdrawable < _controller.policy.value.minimumCredits
                    ? 'You need at least ${_controller.policy.value.minimumCredits} '
                        'coins to withdraw — you have ${_controller.withdrawable}.'
                    : 'Enter an amount between '
                        '${_controller.policy.value.minimumCredits} and '
                        '${_controller.withdrawable} coins.',
                style: AppTextStyles.caption,
              ),
            ],
            if (_controller.amountCredits.value > 0 &&
                _controller.validationError == null) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: AppColors.field,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.receipt_long_rounded,
                        size: 18, color: AppColors.textSecondary),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'You receive '
                        '${_formatMinor(_controller.payoutMinor, _controller.policy.value.currency)}',
                        style: AppTextStyles.body,
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 22),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('Where it goes',
                    style: AppTextStyles.label.copyWith(fontSize: 15)),
                if (_controller.methods.isNotEmpty)
                  TextButton.icon(
                    onPressed: _openAddMethod,
                    icon: const Icon(Icons.add_rounded, size: 18),
                    label: const Text('Add method'),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            if (_controller.methods.isEmpty)
              EmptyState(
                icon: Icons.account_balance_rounded,
                title: 'No payout method',
                message: 'Add a bank account or UPI id to withdraw.',
                compact: true,
                actionLabel: 'Add payout method',
                onAction: _openAddMethod,
              )
            else
              ..._controller.methods.map(
                (m) => _MethodRow(
                  method: m,
                  selected: _controller.selectedMethodId.value == m.id,
                  onTap: () => _controller.selectMethod(m.id),
                ),
              ),
            const SizedBox(height: 24),
            GradientButton(
              label: 'Request withdrawal',
              loading: _controller.submitting.value,
              onPressed: _controller.canSubmit ? _submit : null,
            ),
            const SizedBox(height: 12),
            Text(
              'The coins are held as soon as you request, so they can\'t be '
              'spent twice. If a request is rejected they go back to your '
              'balance.',
              style: AppTextStyles.caption,
            ),
            const SizedBox(height: 26),
            if (_controller.history.isNotEmpty) ...[
              Text('History',
                  style: AppTextStyles.label.copyWith(fontSize: 15)),
              const SizedBox(height: 12),
              ..._controller.history.map((w) => _HistoryRow(request: w)),
            ],
          ],
        );
      });

  Future<void> _submit() async {
    final error = await _controller.submit();
    if (!mounted) return;
    if (error != null) {
      AppSnackbar.error(context, error);
    } else {
      _amount.clear();
      AppSnackbar.success(context, 'Withdrawal requested');
    }
  }

  String _formatMinor(int minor, String currency) {
    final symbol = currency == 'INR' ? '₹' : '$currency ';
    return '$symbol${(minor / 100).toStringAsFixed(2)}';
  }
}

class _NotAvailableYet extends StatelessWidget {
  const _NotAvailableYet();

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Container(
              height: 84,
              width: 84,
              decoration: const BoxDecoration(
                  color: AppColors.field, shape: BoxShape.circle),
              child: const Icon(Icons.savings_outlined,
                  size: 38, color: AppColors.rose),
            ),
            const SizedBox(height: 22),
            Text('Withdrawals aren\'t live yet',
                textAlign: TextAlign.center, style: AppTextStyles.heading),
            const SizedBox(height: 10),
            Text(
              'Everything you earn is recorded and safe — calls, chat, post '
              'sales and subscriptions all credit your balance. Paying it out '
              'to a bank account is the next piece we are building.',
              textAlign: TextAlign.center,
              style: AppTextStyles.subheading,
            ),
            const SizedBox(height: 24),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(18),
              ),
              child: Row(
                children: [
                  const Icon(Icons.lock_outline_rounded,
                      size: 18, color: AppColors.textSecondary),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      'Nothing expires. Your balance carries over until '
                      'payouts open.',
                      style: AppTextStyles.caption,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
}

class _MethodRow extends StatelessWidget {
  const _MethodRow({
    required this.method,
    required this.selected,
    required this.onTap,
  });

  final PayoutMethod method;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: method.verified ? onTap : null,
        child: Container(
          margin: const EdgeInsets.only(bottom: 10),
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: selected ? AppColors.rose : AppColors.fieldBorder,
              width: selected ? 1.6 : 1,
            ),
          ),
          child: Row(
            children: [
              Icon(
                method.type == 'upi'
                    ? Icons.qr_code_rounded
                    : Icons.account_balance_rounded,
                size: 20,
                color: AppColors.rose,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(method.label,
                        style: AppTextStyles.body
                            .copyWith(fontWeight: FontWeight.w700)),
                    Text(
                      method.verified ? 'Verified' : 'Awaiting verification',
                      style: AppTextStyles.caption.copyWith(
                        color: method.verified
                            ? AppColors.success
                            : AppColors.coral,
                      ),
                    ),
                  ],
                ),
              ),
              if (selected)
                const Icon(Icons.check_circle_rounded,
                    color: AppColors.rose, size: 20),
            ],
          ),
        ),
      );
}

class _HistoryRow extends StatelessWidget {
  const _HistoryRow({required this.request});
  final WithdrawalRequest request;

  @override
  Widget build(BuildContext context) {
    final (label, color) = switch (request.status) {
      WithdrawalStatus.pending => ('Pending', AppColors.coral),
      WithdrawalStatus.processing => ('Processing', AppColors.violet),
      WithdrawalStatus.paid => ('Paid', AppColors.success),
      WithdrawalStatus.rejected => ('Rejected', AppColors.error),
      WithdrawalStatus.failed => ('Failed', AppColors.error),
      WithdrawalStatus.cancelled => ('Cancelled', AppColors.textSecondary),
      WithdrawalStatus.unknown => ('—', AppColors.textSecondary),
    };

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('${request.credits} coins · ${request.amountLabel}',
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                if (request.requestedAt != null)
                  Text(
                    DateFormat('d MMM, HH:mm')
                        .format(request.requestedAt!.toLocal()),
                    style: AppTextStyles.caption,
                  ),
                if (request.rejectionReason?.isNotEmpty ?? false)
                  Text(request.rejectionReason!,
                      style: AppTextStyles.caption
                          .copyWith(color: AppColors.error)),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(
              color: color.withOpacity(0.12),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(label,
                style: TextStyle(
                    color: color, fontWeight: FontWeight.w700, fontSize: 12)),
          ),
        ],
      ),
    );
  }
}
