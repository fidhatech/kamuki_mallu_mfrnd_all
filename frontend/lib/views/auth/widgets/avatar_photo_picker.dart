import 'dart:io';

import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';

/// Tap to add or replace a photo — the circular preview used on both the
/// signup screen (where it is optional) and the onboarding photo step (where
/// it is required to continue).
class AvatarPicker extends StatelessWidget {
  const AvatarPicker({super.key, required this.photo, required this.onTap});

  final File? photo;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          AnimatedContainer(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOut,
            height: 108,
            width: 108,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: AppColors.field,
              border: Border.all(
                color: photo != null ? AppColors.rose : AppColors.fieldBorder,
                width: photo != null ? 2.4 : 1.4,
              ),
              image: photo != null
                  ? DecorationImage(image: FileImage(photo!), fit: BoxFit.cover)
                  : null,
              boxShadow: photo != null
                  ? [
                      BoxShadow(
                        color: AppColors.rose.withOpacity(0.24),
                        blurRadius: 22,
                        spreadRadius: -4,
                        offset: const Offset(0, 8),
                      ),
                    ]
                  : null,
            ),
            child: photo == null
                ? const Icon(Icons.person_outline_rounded,
                    size: 44, color: AppColors.textSecondary)
                : null,
          ),
          Positioned(
            right: -2,
            bottom: -2,
            child: Container(
              height: 34,
              width: 34,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: AppColors.brandGradient,
                border: Border.all(color: Colors.white, width: 2),
              ),
              child: Icon(
                photo == null ? Icons.add_a_photo_rounded : Icons.edit_rounded,
                size: 16,
                color: Colors.white,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Camera or gallery — a real choice rather than a silent jump to one.
class PhotoSourceSheet extends StatelessWidget {
  const PhotoSourceSheet({super.key});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 28),
      decoration: const BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            height: 4,
            width: 44,
            decoration: BoxDecoration(
              color: AppColors.divider,
              borderRadius: BorderRadius.circular(4),
            ),
          ),
          const SizedBox(height: 20),
          Text('Add a photo', style: AppTextStyles.heading),
          const SizedBox(height: 18),
          _PhotoSourceOption(
            icon: Icons.photo_camera_rounded,
            title: 'Take a photo',
            subtitle: 'Use the camera now',
            onTap: () => Navigator.of(context).pop(ImageSourceChoice.camera),
          ),
          const SizedBox(height: 10),
          _PhotoSourceOption(
            icon: Icons.photo_library_rounded,
            title: 'Choose from gallery',
            subtitle: 'Pick an existing photo',
            onTap: () => Navigator.of(context).pop(ImageSourceChoice.gallery),
          ),
          const SizedBox(height: 14),
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Cancel',
                style: TextStyle(
                    color: AppColors.textSecondary,
                    fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }
}

/// Mirrors `package:image_picker`'s `ImageSource` so this widget file has no
/// dependency on the plugin itself — the caller maps this back.
enum ImageSourceChoice { camera, gallery }

class _PhotoSourceOption extends StatelessWidget {
  const _PhotoSourceOption({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Row(
              children: [
                Container(
                  height: 44,
                  width: 44,
                  decoration: BoxDecoration(
                    color: AppColors.rose.withOpacity(0.12),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(icon, color: AppColors.rose, size: 21),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title,
                          style: AppTextStyles.body
                              .copyWith(fontWeight: FontWeight.w700)),
                      Text(subtitle, style: AppTextStyles.caption),
                    ],
                  ),
                ),
                const Icon(Icons.chevron_right_rounded,
                    color: AppColors.textSecondary),
              ],
            ),
          ),
        ),
      );
}
