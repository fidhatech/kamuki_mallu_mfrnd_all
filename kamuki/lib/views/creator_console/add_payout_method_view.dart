import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/withdrawal_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';

/// Where a creator tells us where their money should go — a bank account or
/// a UPI id. Validated client-side for the everyday typo (a VPA with no `@`,
/// a short IFSC) before ever reaching the server, which still re-validates
/// and, on the razorpayx provider, runs Fund Account Validation before the
/// method can be used.
class AddPayoutMethodView extends StatefulWidget {
  const AddPayoutMethodView({super.key});

  @override
  State<AddPayoutMethodView> createState() => _AddPayoutMethodViewState();
}

class _AddPayoutMethodViewState extends State<AddPayoutMethodView> {
  final WithdrawalController _controller = Get.find<WithdrawalController>();

  String _type = 'upi';
  final _vpa = TextEditingController();
  final _accountHolderName = TextEditingController();
  final _ifsc = TextEditingController();
  final _accountNumber = TextEditingController();

  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _vpa.dispose();
    _accountHolderName.dispose();
    _ifsc.dispose();
    _accountNumber.dispose();
    super.dispose();
  }

  String? get _validationError {
    if (_type == 'upi') {
      final vpa = _vpa.text.trim();
      if (vpa.isEmpty) return null;
      if (!vpa.contains('@')) return 'Enter a valid UPI id, like name@bank.';
      return null;
    }
    if (_accountHolderName.text.trim().isEmpty &&
        _ifsc.text.trim().isEmpty &&
        _accountNumber.text.trim().isEmpty) {
      return null;
    }
    if (_accountHolderName.text.trim().isEmpty) {
      return 'Enter the name on the account.';
    }
    if (_ifsc.text.trim().length != 11) {
      return 'IFSC codes are 11 characters.';
    }
    if (_accountNumber.text.trim().isEmpty) {
      return 'Enter the account number.';
    }
    return null;
  }

  bool get _canSubmit {
    if (_submitting) return false;
    if (_validationError != null) return false;
    if (_type == 'upi') return _vpa.text.trim().contains('@');
    return _accountHolderName.text.trim().isNotEmpty &&
        _ifsc.text.trim().length == 11 &&
        _accountNumber.text.trim().isNotEmpty;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Add payout method',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
        children: [
          Text('Where it goes',
              style: AppTextStyles.label.copyWith(fontSize: 15)),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: _TypeChip(
                  icon: Icons.qr_code_rounded,
                  label: 'UPI',
                  selected: _type == 'upi',
                  onTap: () => setState(() => _type = 'upi'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _TypeChip(
                  icon: Icons.account_balance_rounded,
                  label: 'Bank account',
                  selected: _type == 'bank_account',
                  onTap: () => setState(() => _type = 'bank_account'),
                ),
              ),
            ],
          ),
          const SizedBox(height: 22),
          if (_type == 'upi')
            _Field(
              label: 'UPI id',
              hint: 'name@bank',
              controller: _vpa,
              onChanged: () => setState(() {}),
              keyboardType: TextInputType.emailAddress,
            )
          else ...[
            _Field(
              label: 'Account holder name',
              hint: 'As it appears on the bank account',
              controller: _accountHolderName,
              onChanged: () => setState(() {}),
            ),
            const SizedBox(height: 16),
            _Field(
              label: 'IFSC code',
              hint: 'HDFC0000123',
              controller: _ifsc,
              onChanged: () => setState(() {}),
              textCapitalization: TextCapitalization.characters,
            ),
            const SizedBox(height: 16),
            _Field(
              label: 'Account number',
              hint: '000123456789',
              controller: _accountNumber,
              onChanged: () => setState(() {}),
              keyboardType: TextInputType.number,
            ),
          ],
          if (_validationError != null) ...[
            const SizedBox(height: 10),
            Text(_validationError!,
                style: AppTextStyles.caption.copyWith(color: AppColors.error)),
          ],
          if (_error != null) ...[
            const SizedBox(height: 10),
            Text(_error!,
                style: AppTextStyles.caption.copyWith(color: AppColors.error)),
          ],
          const SizedBox(height: 26),
          GradientButton(
            label: 'Add payout method',
            loading: _submitting,
            onPressed: _canSubmit ? _submit : null,
          ),
        ],
      ),
    );
  }

  Future<void> _submit() async {
    setState(() {
      _submitting = true;
      _error = null;
    });

    final details = _type == 'upi'
        ? {'vpa': _vpa.text.trim()}
        : {
            'accountHolderName': _accountHolderName.text.trim(),
            'ifsc': _ifsc.text.trim().toUpperCase(),
            'accountNumber': _accountNumber.text.trim(),
          };

    final error = await _controller.addMethod(type: _type, details: details);

    if (!mounted) return;
    setState(() => _submitting = false);

    if (error != null) {
      setState(() => _error = error);
      return;
    }

    // Show the snackbar on this screen's context BEFORE popping — using `context` after
    // Get.back() risks a deactivated-widget lookup, since the pop can unmount this element
    // before the snackbar call runs.
    AppSnackbar.success(context, 'Payout method added');
    Get.back();
  }
}

class _TypeChip extends StatelessWidget {
  const _TypeChip({
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 14),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: selected ? AppColors.rose : AppColors.fieldBorder,
              width: selected ? 1.6 : 1,
            ),
          ),
          child: Column(
            children: [
              Icon(icon,
                  size: 20,
                  color: selected ? AppColors.rose : AppColors.textSecondary),
              const SizedBox(height: 6),
              Text(label,
                  style: AppTextStyles.body.copyWith(
                    fontWeight: FontWeight.w700,
                    color: selected ? AppColors.rose : AppColors.textPrimary,
                  )),
            ],
          ),
        ),
      );
}

class _Field extends StatelessWidget {
  const _Field({
    required this.label,
    required this.hint,
    required this.controller,
    required this.onChanged,
    this.keyboardType,
    this.textCapitalization = TextCapitalization.none,
  });

  final String label;
  final String hint;
  final TextEditingController controller;
  final VoidCallback onChanged;
  final TextInputType? keyboardType;
  final TextCapitalization textCapitalization;

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: AppTextStyles.label.copyWith(fontSize: 13)),
          const SizedBox(height: 8),
          TextField(
            controller: controller,
            keyboardType: keyboardType,
            textCapitalization: textCapitalization,
            onChanged: (_) => onChanged(),
            decoration: InputDecoration(
              filled: true,
              fillColor: AppColors.surface,
              hintText: hint,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(16),
                borderSide: BorderSide.none,
              ),
            ),
          ),
        ],
      );
}
