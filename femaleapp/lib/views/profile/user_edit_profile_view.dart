import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';
import 'package:image_picker/image_picker.dart';

import '../../controllers/auth_controller.dart';
import '../../core/media/upload_service.dart';
import '../../core/network/api_exception.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import '../../core/widgets/remote_image.dart';
import '../../data/models/media_model.dart';
import '../../data/repositories/auth_repository.dart';
import '../../data/repositories/media_repository.dart';
import '../auth/widgets/avatar_photo_picker.dart';

/// Edit profile for a plain `user` account: photo, name and date of birth —
/// everything `PATCH /api/auth/me` holds. (A creator's profile lives on
/// their creator profile instead: EditProfileView.)
class UserEditProfileView extends StatefulWidget {
  const UserEditProfileView({super.key});

  @override
  State<UserEditProfileView> createState() => _UserEditProfileViewState();
}

class _UserEditProfileViewState extends State<UserEditProfileView> {
  final AuthController _auth = Get.find<AuthController>();
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();

  DateTime? _dateOfBirth;
  String? _photoUrl;

  /// A newly picked photo: shown at once, uploaded at once (a media id can
  /// only be attached once its upload is confirmed), attached on Save.
  File? _newPhoto;
  String? _newPhotoId;
  bool _uploading = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final user = _auth.user.value;
    _name.text = user?.name ?? '';
    _dateOfBirth = DateTime.tryParse(user?.dateOfBirth ?? '')?.toLocal();
    _resolvePhoto(user?.profilePhotoId);
  }

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _resolvePhoto(String? id) async {
    if (id == null || id.isEmpty) return;
    try {
      final ref = await Get.find<MediaRepository>().viewUrl(id);
      if (mounted && ref.url.isNotEmpty) setState(() => _photoUrl = ref.url);
    } catch (_) {
      // No photo, or it's gone — the monogram is enough.
    }
  }

  DateTime get _latestAllowedBirthday {
    final now = DateTime.now();
    return DateTime(now.year - 18, now.month, now.day);
  }

  Future<void> _pickPhoto() async {
    final choice = await showModalBottomSheet<ImageSourceChoice>(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => const PhotoSourceSheet(),
    );
    if (choice == null || !mounted) return;

    XFile? picked;
    try {
      picked = await ImagePicker().pickImage(
        source: choice == ImageSourceChoice.camera
            ? ImageSource.camera
            : ImageSource.gallery,
        maxWidth: 1400,
        imageQuality: 88,
      );
    } on PlatformException catch (e) {
      if (mounted) {
        AppSnackbar.error(
            context,
            e.message?.isNotEmpty == true
                ? e.message!
                : 'Couldn\'t open the camera or photo library.');
      }
      return;
    }
    if (picked == null || !mounted) return;

    final file = File(picked.path);
    setState(() {
      _newPhoto = file;
      _newPhotoId = null;
      _uploading = true;
    });
    try {
      final id = await Get.find<UploadService>()
          .upload(file: file, kind: MediaKind.profilePhoto);
      if (mounted && _newPhoto == file) setState(() => _newPhotoId = id);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() => _newPhoto = null);
        AppSnackbar.error(context, e.message);
      }
    } catch (_) {
      if (mounted) {
        setState(() => _newPhoto = null);
        AppSnackbar.error(context, 'Upload failed. Please try again.');
      }
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _pickBirthday() async {
    final latest = _latestAllowedBirthday;
    final stored = _dateOfBirth;
    // The picker asserts if its initial date is out of range — clamp instead.
    final initial = stored == null || stored.isAfter(latest)
        ? DateTime(latest.year - 4, 1, 1)
        : stored;
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(1940),
      lastDate: latest,
      helpText: 'Your date of birth',
    );
    if (picked != null) setState(() => _dateOfBirth = picked);
  }

  Future<void> _save() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final user = _auth.user.value;
    if (user == null) return;

    final name = _name.text.trim().replaceAll(RegExp(r'\s+'), ' ');
    final oldDob = DateTime.tryParse(user.dateOfBirth ?? '')?.toLocal();
    final dob = _dateOfBirth;
    final dobChanged = dob != null &&
        (oldDob == null ||
            oldDob.year != dob.year ||
            oldDob.month != dob.month ||
            oldDob.day != dob.day);

    final nameChanged = name != user.name;
    if (!nameChanged && !dobChanged && _newPhotoId == null) {
      Get.back();
      return;
    }

    setState(() => _saving = true);
    try {
      final updated = await Get.find<AuthRepository>().updateProfile(
        name: nameChanged ? name : null,
        profilePhotoId: _newPhotoId,
        // Always sent when known, even unchanged: the server refuses a
        // request carrying no photo and no date of birth. Midday UTC, so no
        // timezone can shift it onto another day.
        dateOfBirth:
            dob == null ? null : DateTime.utc(dob.year, dob.month, dob.day, 12),
      );
      await _auth.adoptUser(updated);
      if (!mounted) return;
      Get.back();
      AppSnackbar.success(context, 'Profile updated');
    } on ApiException catch (e) {
      if (mounted) AppSnackbar.error(context, e.message);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final busy = _saving || _uploading;
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Edit profile',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 40),
          children: [
            Center(child: _photo()),
            const SizedBox(height: 28),
            Text('Name', style: AppTextStyles.label),
            const SizedBox(height: 8),
            TextFormField(
              controller: _name,
              style: AppTextStyles.body,
              cursorColor: AppColors.primary,
              maxLength: 50,
              textCapitalization: TextCapitalization.words,
              textInputAction: TextInputAction.done,
              buildCounter: (_,
                      {required currentLength, required isFocused, maxLength}) =>
                  null,
              decoration: _fieldDecoration(
                  hint: 'Your name', icon: Icons.badge_outlined),
              validator: (value) {
                final trimmed = (value ?? '').trim();
                if (trimmed.isEmpty) return 'Enter your name';
                if (trimmed.length < 2) return 'That name looks a little short';
                return null;
              },
            ),
            const SizedBox(height: 10),
            Text('Date of birth', style: AppTextStyles.label),
            const SizedBox(height: 8),
            _DateField(value: _dateOfBirth, onTap: _pickBirthday),
            const SizedBox(height: 6),
            Text('You must be 18 or older.', style: AppTextStyles.caption),
            const SizedBox(height: 28),
            GradientButton(
              label: _uploading ? 'Uploading photo…' : 'Save changes',
              loading: _saving,
              onPressed: busy ? null : _save,
            ),
          ],
        ),
      ),
    );
  }

  Widget _photo() {
    final user = _auth.user.value;
    final initials = (user?.name ?? '?')
        .trim()
        .split(RegExp(r'\s+'))
        .where((p) => p.isNotEmpty)
        .take(2)
        .map((p) => p[0].toUpperCase())
        .join();
    return GestureDetector(
      onTap: _uploading ? null : _pickPhoto,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          ClipOval(
            child: SizedBox(
              height: 112,
              width: 112,
              child: _newPhoto != null
                  ? Image.file(_newPhoto!, fit: BoxFit.cover)
                  : RemoteImage(
                      url: _photoUrl,
                      cacheKey: user?.profilePhotoId,
                      width: 112,
                      height: 112,
                      fallbackInitials: initials.isEmpty ? '?' : initials,
                    ),
            ),
          ),
          if (_uploading)
            Positioned.fill(
              child: ClipOval(
                child: ColoredBox(
                  color: Colors.black38,
                  child: const Center(
                    child: SizedBox(
                      height: 26,
                      width: 26,
                      child: CircularProgressIndicator(
                          strokeWidth: 2.4, color: Colors.white),
                    ),
                  ),
                ),
              ),
            ),
          Positioned(
            right: -2,
            bottom: -2,
            child: Container(
              height: 36,
              width: 36,
              decoration: BoxDecoration(
                color: AppColors.rose,
                shape: BoxShape.circle,
                border: Border.all(color: AppColors.background, width: 3),
              ),
              child: const Icon(Icons.photo_camera_rounded,
                  size: 17, color: Colors.white),
            ),
          ),
        ],
      ),
    );
  }

  InputDecoration _fieldDecoration(
          {required String hint, required IconData icon}) =>
      InputDecoration(
        hintText: hint,
        hintStyle: AppTextStyles.body.copyWith(
          color: AppColors.textSecondary,
          fontWeight: FontWeight.w400,
        ),
        filled: true,
        fillColor: AppColors.field,
        prefixIcon: Icon(icon, color: AppColors.textSecondary),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide.none,
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide.none,
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: AppColors.rose, width: 1.4),
        ),
      );
}

class _DateField extends StatelessWidget {
  const _DateField({required this.value, required this.onTap});

  final DateTime? value;
  final VoidCallback onTap;

  String get _label {
    final date = value;
    if (date == null) return 'Choose your date of birth';
    final now = DateTime.now();
    var age = now.year - date.year;
    if (now.month < date.month ||
        (now.month == date.month && now.day < date.day)) {
      age--;
    }
    return '${date.day.toString().padLeft(2, '0')}/'
        '${date.month.toString().padLeft(2, '0')}/${date.year}  ·  $age years';
  }

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 17),
          decoration: BoxDecoration(
            color: AppColors.field,
            borderRadius: BorderRadius.circular(16),
          ),
          child: Row(
            children: [
              Icon(Icons.cake_outlined, color: AppColors.textSecondary),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  _label,
                  style: value == null
                      ? AppTextStyles.body.copyWith(
                          color: AppColors.textSecondary,
                          fontWeight: FontWeight.w400)
                      : AppTextStyles.body,
                ),
              ),
              Icon(Icons.edit_calendar_outlined,
                  size: 18, color: AppColors.textSecondary),
            ],
          ),
        ),
      );
}
