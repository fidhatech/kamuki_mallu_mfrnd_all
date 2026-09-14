import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/otp_controller.dart';
import '../../controllers/provider_console_controller.dart';
import '../../core/constants/auth_constants.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/utils/auth_errors.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import 'onboarding_photo_view.dart';
import 'widgets/auth_backdrop.dart';
import 'widgets/auth_header.dart';
import 'widgets/auth_sheet.dart';
import 'widgets/onboarding_progress.dart';

/// Wizard step 2: date of birth, either role. A `service_provider` writes
/// theirs onto their creator profile ([ProviderConsoleController.saveProfile]);
/// a plain `user` writes theirs onto the account itself ([OtpController]).
/// The question and the picker are identical either way — only where the
/// answer is saved differs, so this screen decides that once by [role]
/// rather than the caller branching.
class OnboardingDobView extends StatefulWidget {
  const OnboardingDobView({super.key, required this.role});

  final String role;

  @override
  State<OnboardingDobView> createState() => _OnboardingDobViewState();
}

class _OnboardingDobViewState extends State<OnboardingDobView> {
  final OtpController _otp = Get.find<OtpController>();
  DateTime? _dob;
  String? _error;

  bool get _isCreator => widget.role == AuthConstants.roleServiceProvider;

  DateTime get _latestAllowed {
    final now = DateTime.now();
    return DateTime(now.year - 18, now.month, now.day);
  }

  Future<void> _pick() async {
    final latest = _latestAllowed;
    final initial = _dob != null && !_dob!.isAfter(latest)
        ? _dob!
        : DateTime(latest.year - 4, 1, 1);
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(1940),
      lastDate: latest,
      helpText: 'Your date of birth',
    );
    if (picked != null) setState(() => _dob = picked);
  }

  Future<void> _continue() async {
    final dob = _dob;
    if (dob == null) {
      setState(() => _error = 'Pick your date of birth to continue.');
      return;
    }
    setState(() => _error = null);

    try {
      if (_isCreator) {
        final console = Get.find<ProviderConsoleController>();
        final message = await console.saveProfile(dateOfBirth: dob);
        if (message != null) {
          if (!mounted) return;
          AppSnackbar.error(context, message);
          return;
        }
      } else {
        await _otp.setDateOfBirth(dob);
      }
      if (!mounted) return;
      Get.to(
        () => OnboardingPhotoView(role: widget.role),
        transition: Transition.rightToLeftWithFade,
        duration: const Duration(milliseconds: 420),
        curve: Curves.easeOutCubic,
      );
    } on AuthFlowException catch (e) {
      if (!mounted) return;
      AppSnackbar.error(context, e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.violet,
      resizeToAvoidBottomInset: false,
      body: Stack(
        children: [
          const Positioned.fill(child: AuthBackdrop()),
          const AuthHeader(
            title: 'How old\nare you?',
            subtitle: 'Only your age is ever shown — never the date itself.',
            showBack: true,
          ),
          Align(
            alignment: Alignment.bottomCenter,
            child: AuthSheet(
              maxHeightFactor: 0.62,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  OnboardingProgress(
                    step: 2,
                    total: onboardingStepCountForRole(widget.role),
                  ),
                  const SizedBox(height: 18),
                  const Text('Date of birth', style: AppTextStyles.heading),
                  const SizedBox(height: 6),
                  const Text(
                    'You must be 18 or older to use Fidha.',
                    style: AppTextStyles.subheading,
                  ),
                  const SizedBox(height: 22),
                  _DobField(
                      value: _dob, onTap: _pick, hasError: _error != null),
                  if (_error != null) ...[
                    const SizedBox(height: 10),
                    Text(
                      _error!,
                      style: const TextStyle(
                        color: AppColors.error,
                        fontWeight: FontWeight.w600,
                        fontSize: 13,
                      ),
                    ),
                  ],
                  const SizedBox(height: 26),
                  Obx(
                    () => GradientButton(
                      label: 'Continue',
                      trailingIcon: Icons.arrow_forward_rounded,
                      loading: _otp.busy.value,
                      onPressed: _otp.busy.value ? null : _continue,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _DobField extends StatelessWidget {
  const _DobField(
      {required this.value, required this.onTap, required this.hasError});

  final DateTime? value;
  final VoidCallback onTap;
  final bool hasError;

  static const _months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  @override
  Widget build(BuildContext context) {
    final v = value;
    final label = v == null
        ? 'Choose your date of birth'
        : '${_months[v.month - 1]} ${v.day}, ${v.year}';

    return Material(
      color: AppColors.field,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: hasError ? AppColors.error : Colors.transparent,
              width: 1.4,
            ),
          ),
          child: Row(
            children: [
              Icon(Icons.cake_outlined,
                  color: v == null ? AppColors.textSecondary : AppColors.rose),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  label,
                  style: AppTextStyles.body.copyWith(
                    color: v == null
                        ? AppColors.textSecondary
                        : AppColors.textPrimary,
                    fontWeight: v == null ? FontWeight.w400 : FontWeight.w700,
                  ),
                ),
              ),
              const Icon(Icons.edit_calendar_rounded,
                  color: AppColors.textSecondary, size: 20),
            ],
          ),
        ),
      ),
    );
  }
}
