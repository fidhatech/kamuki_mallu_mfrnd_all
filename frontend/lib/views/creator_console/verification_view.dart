import 'dart:io';

import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:image_picker/image_picker.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/provider_profile_model.dart';

/// Voice verification.
///
/// The screen is careful about one thing: **recording a sample does not change
/// anything about the account's status.** The endpoint stores the file and
/// nothing else — a live creator stays live, and a suspended creator cannot
/// lift a suspension by uploading again. Implying otherwise would leave a
/// suspended creator re-recording forever waiting for a review that is not
/// coming.
class VerificationView extends StatefulWidget {
  const VerificationView({super.key});

  @override
  State<VerificationView> createState() => _VerificationViewState();
}

class _VerificationViewState extends State<VerificationView> {
  final ProviderConsoleController _console =
      Get.find<ProviderConsoleController>();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Voice verification',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: Obx(() {
        final profile = _console.profile.value;
        if (profile == null) return const LoadingState(height: 400);
        final verification = profile.verification;

        return ListView(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
          children: [
            _StatusCard(verification: verification),
            const SizedBox(height: 20),
            Text('Your recording',
                style: AppTextStyles.label.copyWith(fontSize: 15)),
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(18),
              decoration: BoxDecoration(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(20),
              ),
              child: Column(
                children: [
                  Row(
                    children: [
                      Container(
                        height: 46,
                        width: 46,
                        decoration: BoxDecoration(
                          color: AppColors.rose.withOpacity(0.1),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: const Icon(Icons.mic_rounded,
                            color: AppColors.rose),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              verification.hasVoiceSample
                                  ? 'Sample on file'
                                  : 'No sample yet',
                              style: AppTextStyles.body
                                  .copyWith(fontWeight: FontWeight.w700),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              verification.hasVoiceSample
                                  ? 'Only you and the admin team can hear it.'
                                  : 'Record a short clip introducing yourself.',
                              style: AppTextStyles.caption,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  Obx(() {
                    final progress = _console.voiceUploadProgress.value;
                    if (progress == null) return const SizedBox.shrink();
                    return Padding(
                      padding: const EdgeInsets.only(top: 16),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(4),
                        child: LinearProgressIndicator(
                          value: progress,
                          minHeight: 5,
                          backgroundColor: AppColors.field,
                          color: AppColors.rose,
                        ),
                      ),
                    );
                  }),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: _pickSample,
                      style: OutlinedButton.styleFrom(
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        side: const BorderSide(color: AppColors.fieldBorder),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(16)),
                      ),
                      icon: const Icon(Icons.upload_rounded,
                          color: AppColors.rose, size: 18),
                      label: Text(
                        verification.hasVoiceSample
                            ? 'Replace recording'
                            : 'Upload a recording',
                        style: const TextStyle(
                            color: AppColors.textPrimary,
                            fontWeight: FontWeight.w700),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 18),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: AppColors.field,
                borderRadius: BorderRadius.circular(18),
              ),
              child: Row(
                children: [
                  const Icon(Icons.info_outline_rounded,
                      size: 18, color: AppColors.textSecondary),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      'Uploading a recording does not change your account '
                      'status. It gives the admin team something to check when '
                      'they review you.',
                      style: AppTextStyles.caption,
                    ),
                  ),
                ],
              ),
            ),
          ],
        );
      }),
    );
  }

  /// The picker takes any file the platform will hand us; the server owns the
  /// audio allowlist and answers `400` for anything it does not accept.
  Future<void> _pickSample() async {
    final picked = await ImagePicker().pickMedia();
    if (picked == null) return;
    final error = await _console.uploadVoiceSample(File(picked.path));
    if (!mounted) return;
    if (error != null) {
      AppSnackbar.error(context, error);
    } else {
      AppSnackbar.success(context, 'Recording saved');
    }
  }
}

class _StatusCard extends StatelessWidget {
  const _StatusCard({required this.verification});
  final VerificationInfo verification;

  @override
  Widget build(BuildContext context) {
    final (title, body, color, icon) = switch (verification.state) {
      VerificationState.approved => (
          'You\'re live',
          'You appear in discovery and can take calls and chats right now.',
          AppColors.success,
          Icons.verified_rounded,
        ),
      VerificationState.rejected => (
          'Suspended',
          verification.rejectionReason?.isNotEmpty == true
              ? '${verification.rejectionReason}\n\nOnly an admin can lift this.'
              : 'An admin has suspended your account. Only an admin can lift it.',
          AppColors.error,
          Icons.pause_circle_filled_rounded,
        ),
      VerificationState.pending || VerificationState.unverified => (
          'Not live yet',
          'Your account is waiting on a review.',
          AppColors.coral,
          Icons.hourglass_top_rounded,
        ),
    };

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: color.withOpacity(0.08),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: color.withOpacity(0.25)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: AppTextStyles.body.copyWith(
                        fontWeight: FontWeight.w800, color: color)),
                const SizedBox(height: 6),
                Text(body, style: AppTextStyles.body),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
