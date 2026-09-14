import 'dart:io';

import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:image_picker/image_picker.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/constants/auth_constants.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import '../../core/widgets/remote_image.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/provider_profile_model.dart';

/// The creator's profile editor — `PATCH /api/provider/me`.
///
/// Three rules come from the API and are enforced here rather than left to a
/// `400`: the bio is capped at 500 characters, the date of birth must be 18 or
/// over (the picker simply cannot reach a younger date), and a photo is only
/// attachable once its upload is **confirmed**, which is why the file is
/// uploaded the moment it is picked rather than on save.
///
/// Everything is partial. Only the fields the creator actually changed are
/// sent, so a save never overwrites something this screen did not show.
class EditProfileView extends StatefulWidget {
  const EditProfileView({super.key});

  @override
  State<EditProfileView> createState() => _EditProfileViewState();
}

class _EditProfileViewState extends State<EditProfileView> {
  final ProviderConsoleController _console =
      Get.find<ProviderConsoleController>();

  final _formKey = GlobalKey<FormState>();
  final _displayName = TextEditingController();
  final _bio = TextEditingController();

  String? _gender;
  DateTime? _dateOfBirth;
  List<String> _languages = const [];
  List<String> _categories = const [];

  /// What the screen was seeded with, so the save can send only real changes.
  ProviderProfile? _original;
  bool _uploadingPhoto = false;

  static const _languageSuggestions = [
    'hindi',
    'english',
    'malayalam',
    'tamil',
    'telugu',
    'kannada',
    'marathi',
    'bengali',
    'punjabi',
  ];

  static const _categorySuggestions = [
    'music',
    'dance',
    'comedy',
    'fitness',
    'talk',
    'astrology',
    'gaming',
    'cooking',
  ];

  @override
  void initState() {
    super.initState();
    _seed(_console.profile.value);
  }

  @override
  void dispose() {
    _displayName.dispose();
    _bio.dispose();
    super.dispose();
  }

  void _seed(ProviderProfile? profile) {
    if (profile == null || _original != null) return;
    _original = profile;
    _displayName.text = profile.displayName;
    _bio.text = profile.bio ?? '';
    _gender = profile.gender;
    _dateOfBirth = profile.dateOfBirth;
    _languages = List<String>.from(profile.languages);
    _categories = List<String>.from(profile.categories);
  }

  /// 18 is the floor the backend enforces, so the picker never offers a date
  /// that would come back as a `400`.
  DateTime get _latestAllowedBirthday {
    final now = DateTime.now();
    return DateTime(now.year - 18, now.month, now.day);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Edit profile',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: Obx(() {
        final profile = _console.profile.value;
        if (profile == null) {
          if (_console.loading.value) return const LoadingState(height: 400);
          return Padding(
            padding: const EdgeInsets.all(20),
            child: ErrorStateView(
              title: 'Couldn\'t load your profile',
              message: _console.error.value ?? 'Please try again.',
              onRetry: _console.load,
            ),
          );
        }
        _seed(profile);

        return Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 40),
            children: [
              if (profile.verification.isSuspended) const _HiddenMediaNotice(),
              _PhotoEditor(
                console: _console,
                profile: profile,
                busy: _uploadingPhoto,
                onPick: _pickPhoto,
              ),
              const SizedBox(height: 24),
              Text('Display name', style: AppTextStyles.label),
              const SizedBox(height: 8),
              TextFormField(
                controller: _displayName,
                style: AppTextStyles.body,
                cursorColor: AppColors.primary,
                textInputAction: TextInputAction.next,
                decoration: _fieldDecoration(
                  hint: 'The name people see',
                  icon: Icons.badge_outlined,
                ),
                validator: (value) {
                  final trimmed = (value ?? '').trim();
                  if (trimmed.isEmpty) return 'Pick a name people will see';
                  if (trimmed.length < 2) {
                    return 'That name looks a little short';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 18),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('About you', style: AppTextStyles.label),
                  Text('${_bio.text.characters.length}/500',
                      style: AppTextStyles.caption),
                ],
              ),
              const SizedBox(height: 8),
              TextFormField(
                controller: _bio,
                style: AppTextStyles.body,
                cursorColor: AppColors.primary,
                maxLines: 4,
                // The API's own cap. Enforcing it here means the creator sees
                // the limit while typing instead of losing a paragraph to a
                // `400` on save.
                maxLength: 500,
                buildCounter: (_,
                        {required currentLength,
                        required isFocused,
                        maxLength}) =>
                    null,
                onChanged: (_) => setState(() {}),
                decoration: _fieldDecoration(
                  hint: 'A line or two about you',
                  icon: Icons.notes_rounded,
                ),
              ),
              const SizedBox(height: 18),
              Text('Gender', style: AppTextStyles.label),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: _ChoiceTile(
                      label: 'Woman',
                      icon: Icons.woman_rounded,
                      selected: _gender == AuthConstants.genderFemale,
                      onTap: () => setState(
                          () => _gender = AuthConstants.genderFemale),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _ChoiceTile(
                      label: 'Man',
                      icon: Icons.man_rounded,
                      selected: _gender == AuthConstants.genderMale,
                      onTap: () =>
                          setState(() => _gender = AuthConstants.genderMale),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 18),
              Text('Date of birth', style: AppTextStyles.label),
              const SizedBox(height: 8),
              _DateField(
                value: _dateOfBirth,
                onTap: _pickBirthday,
              ),
              const SizedBox(height: 6),
              Text(
                'Only your age is ever shown — the date itself is never sent '
                'to anyone but you.',
                style: AppTextStyles.caption,
              ),
              const SizedBox(height: 22),
              _TagEditor(
                title: 'Languages',
                hint: 'People filter discovery by language, so add every one '
                    'you are comfortable in.',
                values: _languages,
                suggestions: _languageSuggestions,
                onChanged: (next) => setState(() => _languages = next),
              ),
              const SizedBox(height: 22),
              _TagEditor(
                title: 'Categories',
                hint: 'What you like talking about.',
                values: _categories,
                suggestions: _categorySuggestions,
                onChanged: (next) => setState(() => _categories = next),
              ),
              const SizedBox(height: 28),
              GradientButton(
                label: 'Save changes',
                loading: _console.saving.value,
                onPressed: _console.saving.value ? null : _save,
              ),
            ],
          ),
        );
      }),
    );
  }

  InputDecoration _fieldDecoration({
    required String hint,
    required IconData icon,
  }) =>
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
          borderSide: const BorderSide(color: AppColors.rose, width: 1.4),
        ),
      );

  Future<void> _pickBirthday() async {
    final latest = _latestAllowedBirthday;
    final stored = _dateOfBirth;
    // The picker asserts if its initial date falls outside the range, and a
    // stored date could in principle sit outside it — clamp rather than crash.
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

  /// Uploads straight away: a `mediaId` is only attachable once its upload is
  /// confirmed, so "pick now, upload on save" would fail at the PATCH.
  Future<void> _pickPhoto({required bool isCover}) async {
    final picked = await ImagePicker().pickImage(
      source: ImageSource.gallery,
      maxWidth: isCover ? 2000 : 1400,
      imageQuality: 88,
    );
    if (picked == null) return;

    setState(() => _uploadingPhoto = true);
    final error =
        await _console.uploadPhoto(File(picked.path), isCover: isCover);
    if (!mounted) return;
    setState(() => _uploadingPhoto = false);

    if (error != null) {
      AppSnackbar.error(context, error);
    } else {
      AppSnackbar.success(
          context, isCover ? 'Cover photo updated' : 'Photo updated');
    }
  }

  /// Sends only what changed. A partial PATCH is the contract, and sending the
  /// whole form back would overwrite a field another screen had just moved.
  Future<void> _save() async {
    FocusScope.of(context).unfocus();
    if (!_formKey.currentState!.validate()) return;

    final original = _original;
    if (original == null) return;

    final displayName = _displayName.text.trim();
    final bio = _bio.text.trim();

    final sameLanguages = _sameList(original.languages, _languages);
    final sameCategories = _sameList(original.categories, _categories);

    final changed = displayName != original.displayName ||
        bio != (original.bio ?? '') ||
        (_gender != null && _gender != original.gender) ||
        !_sameDate(_dateOfBirth, original.dateOfBirth) ||
        !sameLanguages ||
        !sameCategories;

    if (!changed) {
      AppSnackbar.success(context, 'Nothing to save');
      Navigator.of(context).pop();
      return;
    }

    final error = await _console.saveProfile(
      displayName: displayName == original.displayName ? null : displayName,
      bio: bio == (original.bio ?? '') ? null : bio,
      gender: _gender == original.gender ? null : _gender,
      dateOfBirth:
          _sameDate(_dateOfBirth, original.dateOfBirth) ? null : _dateOfBirth,
      languages: sameLanguages ? null : _languages,
      categories: sameCategories ? null : _categories,
    );

    if (!mounted) return;
    if (error != null) {
      // The API's messages are written to be shown — "Bio must be at most 500
      // characters" is already the right sentence.
      AppSnackbar.error(context, error);
      return;
    }
    _original = _console.profile.value;
    AppSnackbar.success(context, 'Profile saved');
    Navigator.of(context).pop();
  }

  bool _sameList(List<String> a, List<String> b) =>
      a.length == b.length &&
      List<String>.from(a).join('|') == List<String>.from(b).join('|');

  bool _sameDate(DateTime? a, DateTime? b) {
    if (a == null || b == null) return a == null && b == null;
    return a.year == b.year && a.month == b.month && a.day == b.day;
  }
}

/// Cover and profile photo, both tappable. The URLs are presigned GETs the
/// console resolves from the media ids `GET /api/provider/me` returns — the
/// public payload embeds URLs, the creator's own does not.
class _PhotoEditor extends StatelessWidget {
  const _PhotoEditor({
    required this.console,
    required this.profile,
    required this.busy,
    required this.onPick,
  });

  final ProviderConsoleController console;
  final ProviderProfile profile;
  final bool busy;
  final Future<void> Function({required bool isCover}) onPick;

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      final coverUrl = console.coverPhotoUrl.value;
      final photoUrl = console.profilePhotoUrl.value;

      return Column(
        children: [
          Stack(
            clipBehavior: Clip.none,
            children: [
              GestureDetector(
                onTap: busy ? null : () => onPick(isCover: true),
                child: Container(
                  height: 148,
                  width: double.infinity,
                  clipBehavior: Clip.antiAlias,
                  decoration: BoxDecoration(
                    color: AppColors.field,
                    borderRadius: BorderRadius.circular(22),
                  ),
                  child: coverUrl == null
                      ? const Center(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(Icons.add_photo_alternate_outlined,
                                  color: AppColors.textSecondary),
                              SizedBox(height: 6),
                              Text('Add a cover photo',
                                  style: TextStyle(
                                      color: AppColors.textSecondary,
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w600)),
                            ],
                          ),
                        )
                      : RemoteImage(
                          url: coverUrl,
                          cacheKey: profile.coverPhotoId,
                        ),
                ),
              ),
              Positioned(
                left: 18,
                bottom: -34,
                child: GestureDetector(
                  onTap: busy ? null : () => onPick(isCover: false),
                  child: Container(
                    height: 92,
                    width: 92,
                    clipBehavior: Clip.antiAlias,
                    decoration: BoxDecoration(
                      color: AppColors.field,
                      shape: BoxShape.circle,
                      border: Border.all(color: AppColors.surface, width: 3),
                    ),
                    child: photoUrl == null
                        ? const Icon(Icons.person_outline_rounded,
                            color: AppColors.textSecondary, size: 30)
                        : RemoteImage(
                            url: photoUrl,
                            cacheKey: profile.profilePhotoId,
                          ),
                  ),
                ),
              ),
              Positioned(
                right: 12,
                bottom: 12,
                child: Container(
                  padding: const EdgeInsets.symmetric(
                      horizontal: 10, vertical: 6),
                  decoration: BoxDecoration(
                    color: Colors.black.withOpacity(0.45),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (busy)
                        const SizedBox(
                          height: 12,
                          width: 12,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: Colors.white),
                        )
                      else
                        const Icon(Icons.photo_camera_rounded,
                            size: 13, color: Colors.white),
                      const SizedBox(width: 6),
                      Text(
                        busy ? 'Uploading…' : 'Change photos',
                        style: const TextStyle(
                            color: Colors.white,
                            fontSize: 11.5,
                            fontWeight: FontWeight.w700),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 44),
        ],
      );
    });
  }
}

/// A suspension hides the creator's photos and voice sample from everyone but
/// themselves, so the editor badges them rather than letting a creator think
/// the world still sees what they see.
class _HiddenMediaNotice extends StatelessWidget {
  const _HiddenMediaNotice();

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(bottom: 16),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.error.withOpacity(0.07),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            const Icon(Icons.visibility_off_rounded,
                size: 18, color: AppColors.error),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                'While your account is suspended these photos are visible to '
                'you only. Editing them will not lift the suspension.',
                style: AppTextStyles.caption,
              ),
            ),
          ],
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
    final age = _ageFrom(date);
    return '${date.day.toString().padLeft(2, '0')}/'
        '${date.month.toString().padLeft(2, '0')}/${date.year}  ·  $age';
  }

  static String _ageFrom(DateTime dob) {
    final now = DateTime.now();
    var age = now.year - dob.year;
    if (now.month < dob.month ||
        (now.month == dob.month && now.day < dob.day)) {
      age--;
    }
    return '$age years';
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
              const Icon(Icons.cake_outlined, color: AppColors.textSecondary),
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
              const Icon(Icons.edit_calendar_outlined,
                  size: 18, color: AppColors.textSecondary),
            ],
          ),
        ),
      );
}

class _ChoiceTile extends StatelessWidget {
  const _ChoiceTile({
    required this.label,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 14),
          decoration: BoxDecoration(
            color: selected ? AppColors.rose.withOpacity(0.1) : AppColors.field,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: selected ? AppColors.rose : Colors.transparent,
              width: 1.6,
            ),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon,
                  size: 20,
                  color:
                      selected ? AppColors.rose : AppColors.textSecondary),
              const SizedBox(width: 8),
              Text(
                label,
                style: AppTextStyles.body.copyWith(
                  fontWeight: FontWeight.w700,
                  color: selected ? AppColors.rose : AppColors.textPrimary,
                ),
              ),
            ],
          ),
        ),
      );
}

/// Languages and categories are plain string lists server-side, matched
/// case-insensitively in discovery — so everything is stored lower-cased and
/// the suggestions are there to stop "Hindi" and "hindi" becoming two filters.
class _TagEditor extends StatelessWidget {
  const _TagEditor({
    required this.title,
    required this.hint,
    required this.values,
    required this.suggestions,
    required this.onChanged,
  });

  final String title;
  final String hint;
  final List<String> values;
  final List<String> suggestions;
  final ValueChanged<List<String>> onChanged;

  @override
  Widget build(BuildContext context) {
    final unused =
        suggestions.where((s) => !values.contains(s)).toList(growable: false);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: AppTextStyles.label),
        const SizedBox(height: 4),
        Text(hint, style: AppTextStyles.caption),
        const SizedBox(height: 10),
        if (values.isEmpty)
          Text('None yet', style: AppTextStyles.caption)
        else
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final value in values)
                _Chip(
                  label: value,
                  selected: true,
                  icon: Icons.close_rounded,
                  onTap: () => onChanged(
                    [...values]..remove(value),
                  ),
                ),
            ],
          ),
        if (unused.isNotEmpty) ...[
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final value in unused)
                _Chip(
                  label: value,
                  selected: false,
                  icon: Icons.add_rounded,
                  onTap: () => onChanged([...values, value]),
                ),
            ],
          ),
        ],
      ],
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({
    required this.label,
    required this.selected,
    required this.icon,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(
            color: selected ? AppColors.rose : AppColors.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: selected ? AppColors.rose : AppColors.fieldBorder,
            ),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                label,
                style: TextStyle(
                  color: selected ? Colors.white : AppColors.textPrimary,
                  fontWeight: FontWeight.w700,
                  fontSize: 13,
                ),
              ),
              const SizedBox(width: 6),
              Icon(icon,
                  size: 14,
                  color: selected ? Colors.white : AppColors.textSecondary),
            ],
          ),
        ),
      );
}
