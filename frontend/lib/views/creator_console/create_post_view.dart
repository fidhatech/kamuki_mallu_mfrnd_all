import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:get/get.dart';
import 'package:image_picker/image_picker.dart';

import '../../controllers/my_content_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import '../../data/models/content_model.dart';

/// Composing a post.
///
/// Files upload the moment they are picked, so the bytes are already in S3 by
/// the time a caption is written and "Publish" is a single fast request. The
/// screen also insists on a teaser for anything gated: without one, a locked
/// post renders as an empty box to every viewer who has not paid, and the
/// preview is the only thing that makes the lock worth tapping.
///
/// Everything that moves while an upload runs — the thumbnails, each one's
/// progress, and whether Publish is available — is rendered inside [Obx] from
/// the controller's own observable list. It has to be: the upload reports
/// progress on a callback, and a `setState` that only fires once the whole
/// picker loop has finished leaves a spinner frozen over a photo that has
/// already landed.
class CreatePostView extends StatefulWidget {
  const CreatePostView({super.key, required this.controller});

  final MyContentController controller;

  @override
  State<CreatePostView> createState() => _CreatePostViewState();
}

class _CreatePostViewState extends State<CreatePostView> {
  final TextEditingController _caption = TextEditingController();
  PostVisibility _visibility = PostVisibility.public;
  int _price = 50;
  bool _timed = false;
  int _durationHours = 48;

  @override
  void dispose() {
    _caption.dispose();
    widget.controller.clearDrafts();
    super.dispose();
  }

  bool get _isGated => _visibility != PostVisibility.public;

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('New post',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
        children: [
          Obx(() => _MediaStrip(
                drafts: controller.drafts.toList(),
                onAdd: _pick,
                onRemove: controller.removeDraft,
                onRetry: controller.retryDraft,
              )),
          const SizedBox(height: 20),
          TextField(
            controller: _caption,
            maxLines: 4,
            maxLength: 2000,
            decoration: InputDecoration(
              filled: true,
              fillColor: AppColors.surface,
              hintText: 'Write a caption…',
              hintStyle: AppTextStyles.subheading,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(18),
                borderSide: BorderSide.none,
              ),
            ),
          ),
          const SizedBox(height: 8),
          Text('Who can see it',
              style: AppTextStyles.label.copyWith(fontSize: 15)),
          const SizedBox(height: 10),
          _VisibilityOption(
            icon: Icons.public_rounded,
            title: 'Public',
            subtitle: 'Anyone can see it',
            selected: _visibility == PostVisibility.public,
            onTap: () => setState(() => _visibility = PostVisibility.public),
          ),
          _VisibilityOption(
            icon: Icons.workspace_premium_rounded,
            title: 'Subscribers',
            subtitle: 'Anyone with an active weekly subscription',
            selected: _visibility == PostVisibility.subscribers,
            onTap: () =>
                setState(() => _visibility = PostVisibility.subscribers),
          ),
          _VisibilityOption(
            icon: Icons.lock_rounded,
            title: 'Sold separately',
            subtitle: 'Bought post by post — not included in a subscription',
            selected: _visibility == PostVisibility.paid,
            onTap: () => setState(() => _visibility = PostVisibility.paid),
          ),
          if (_visibility == PostVisibility.paid) ...[
            const SizedBox(height: 12),
            _PriceRow(
              price: _price,
              onChanged: (v) => setState(() => _price = v),
            ),
            const SizedBox(height: 10),
            Material(
              // Material rather than a coloured Container so the switch's own
              // splash is not swallowed by a DecoratedBox in between.
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(16),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14),
                child: Column(
                  children: [
                    SwitchListTile.adaptive(
                      contentPadding: EdgeInsets.zero,
                      activeColor: AppColors.rose,
                      value: _timed,
                      onChanged: (v) => setState(() => _timed = v),
                      title: const Text('Time-limited access',
                          style: TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text(
                        _timed
                            ? 'Access expires and can be bought again.'
                            : 'A one-off purchase that never expires.',
                        style: AppTextStyles.caption,
                      ),
                    ),
                    if (_timed)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: Row(
                          children: [
                            Text('Hours', style: AppTextStyles.body),
                            Expanded(
                              child: Slider(
                                activeColor: AppColors.rose,
                                min: 1,
                                max: 168,
                                divisions: 24,
                                label: '$_durationHours h',
                                value: _durationHours.toDouble(),
                                onChanged: (v) =>
                                    setState(() => _durationHours = v.round()),
                              ),
                            ),
                            Text('${_durationHours}h',
                                style: AppTextStyles.label),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ],
          if (_isGated) ...[
            const SizedBox(height: 16),
            Obx(() => _PreviewPicker(
                  drafts: controller.drafts.toList(),
                  selectedIndex: controller.previewIndex.value,
                  onSelect: (i) => controller.previewIndex.value = i,
                )),
          ],
          const SizedBox(height: 24),
          Text(
            'Posts go live straight away. An admin can take one down later, '
            'and if that happens you will still see it here, marked.',
            style: AppTextStyles.caption,
          ),
          const SizedBox(height: 16),
          Obx(() {
            // Reading the list inside the Obx is what makes the button come
            // alive the moment the last upload confirms.
            final drafts = controller.drafts;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                GradientButton(
                  label: 'Publish',
                  loading: controller.publishing.value,
                  onPressed: controller.canPublish ? _publish : null,
                ),
                if (drafts.isEmpty) ...[
                  const SizedBox(height: 8),
                  Text('Add at least one photo or video.',
                      textAlign: TextAlign.center,
                      style: AppTextStyles.caption),
                ] else if (controller.hasFailedDrafts) ...[
                  const SizedBox(height: 8),
                  Text(
                    'One file didn\'t upload. Tap it to try again, or remove it.',
                    textAlign: TextAlign.center,
                    style: AppTextStyles.caption,
                  ),
                ] else if (controller.uploadingDrafts) ...[
                  const SizedBox(height: 8),
                  Text('Still uploading — Publish unlocks when it finishes.',
                      textAlign: TextAlign.center,
                      style: AppTextStyles.caption),
                ],
              ],
            );
          }),
        ],
      ),
    );
  }

  /// Camera or gallery. The sheet is a real choice rather than a silent jump
  /// to the gallery, because a creator shooting something for this post should
  /// not have to leave the app to do it.
  Future<void> _pick() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => const _SourceSheet(),
    );
    if (source == null || !mounted) return;

    final picker = ImagePicker();
    final files = <File>[];
    try {
      if (source == ImageSource.camera) {
        final shot = await picker.pickImage(
          source: ImageSource.camera,
          imageQuality: 90,
        );
        if (shot != null) files.add(File(shot.path));
      } else {
        final picked = await picker.pickMultiImage(imageQuality: 90);
        files.addAll(picked.map((x) => File(x.path)));
      }
    } on PlatformException catch (e) {
      // A denied camera or photo-library permission lands here. The OS message
      // is the useful one — it names the permission the user has to grant.
      if (mounted) {
        AppSnackbar.error(
          context,
          e.message?.isNotEmpty == true
              ? e.message!
              : 'Couldn\'t open that. Check the app\'s photo and camera '
                  'permissions.',
        );
      }
      return;
    }

    if (files.isEmpty) return; // cancelled

    // Staged and uploaded by the controller; the strip is watching its list, so
    // the thumbnails are on screen before the first byte goes up and the
    // progress ring fills in against them.
    await widget.controller.addDrafts(files);

    final error = widget.controller.error.value;
    if (error != null && mounted) {
      AppSnackbar.error(context, error);
      widget.controller.error.value = null;
    }
  }

  Future<void> _publish() async {
    final error = await widget.controller.publish(
      caption: _caption.text.trim(),
      visibility: _visibility,
      priceCredits: _visibility == PostVisibility.paid ? _price : null,
      timed: _timed,
      durationHours: _durationHours,
    );
    if (!mounted) return;
    if (error != null) {
      AppSnackbar.error(context, error);
    } else {
      AppSnackbar.success(context, 'Published');
      Navigator.of(context).pop();
    }
  }
}

/// The staged files. Rebuilt from the controller's list, so a thumbnail
/// appears the moment a file is picked and its overlay tracks the upload:
/// a progress ring while the bytes go up, nothing once it is confirmed, and a
/// retry when it failed.
class _MediaStrip extends StatelessWidget {
  const _MediaStrip({
    required this.drafts,
    required this.onAdd,
    required this.onRemove,
    required this.onRetry,
  });

  final List<DraftMedia> drafts;
  final VoidCallback onAdd;
  final ValueChanged<DraftMedia> onRemove;
  final ValueChanged<DraftMedia> onRetry;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 110,
      child: ListView(
        scrollDirection: Axis.horizontal,
        children: [
          GestureDetector(
            onTap: onAdd,
            child: Container(
              width: 96,
              margin: const EdgeInsets.only(right: 10),
              decoration: BoxDecoration(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: AppColors.fieldBorder),
              ),
              child: const Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(Icons.add_a_photo_outlined, color: AppColors.rose),
                  SizedBox(height: 6),
                  Text('Add',
                      style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: AppColors.textSecondary)),
                ],
              ),
            ),
          ),
          for (final draft in drafts)
            _DraftTile(
              draft: draft,
              onRemove: () => onRemove(draft),
              onRetry: () => onRetry(draft),
            ),
        ],
      ),
    );
  }
}

class _DraftTile extends StatelessWidget {
  const _DraftTile({
    required this.draft,
    required this.onRemove,
    required this.onRetry,
  });

  final DraftMedia draft;
  final VoidCallback onRemove;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: draft.failed ? onRetry : null,
      child: Container(
        width: 96,
        margin: const EdgeInsets.only(right: 10),
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: AppColors.field,
          borderRadius: BorderRadius.circular(16),
        ),
        child: Stack(
          fit: StackFit.expand,
          children: [
            Image.file(draft.file, fit: BoxFit.cover),
            if (draft.uploading)
              _Veil(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    SizedBox(
                      height: 26,
                      width: 26,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.4,
                        // Indeterminate until the first byte is reported: the
                        // presign round-trip has no progress to show, and a
                        // ring stuck at 0% reads as broken.
                        value: draft.progress <= 0 ? null : draft.progress,
                        color: Colors.white,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      draft.progress <= 0
                          ? 'Starting…'
                          : '${(draft.progress * 100).round()}%',
                      style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                          fontWeight: FontWeight.w700),
                    ),
                  ],
                ),
              )
            else if (draft.failed)
              _Veil(
                child: const Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(Icons.refresh_rounded, color: Colors.white, size: 22),
                    SizedBox(height: 4),
                    Text('Retry',
                        style: TextStyle(
                            color: Colors.white,
                            fontSize: 11,
                            fontWeight: FontWeight.w700)),
                  ],
                ),
              )
            else
              // Confirmed and attachable. Worth saying out loud: the whole
              // point of uploading on pick is that Publish is then instant.
              const Positioned(
                left: 4,
                bottom: 4,
                child: _ReadyBadge(),
              ),
            Positioned(
              top: 2,
              right: 2,
              child: GestureDetector(
                onTap: onRemove,
                child: Container(
                  padding: const EdgeInsets.all(3),
                  decoration: BoxDecoration(
                    color: Colors.black.withOpacity(0.5),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.close_rounded,
                      size: 14, color: Colors.white),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Veil extends StatelessWidget {
  const _Veil({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
        color: Colors.black.withOpacity(0.45),
        child: child,
      );
}

class _ReadyBadge extends StatelessWidget {
  const _ReadyBadge();

  @override
  Widget build(BuildContext context) => DecoratedBox(
        decoration: BoxDecoration(
          color: Colors.black.withOpacity(0.45),
          borderRadius: BorderRadius.circular(10),
        ),
        child: const Padding(
          padding: EdgeInsets.symmetric(horizontal: 6, vertical: 3),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.check_rounded, size: 11, color: Colors.white),
              SizedBox(width: 3),
              Text('Ready',
                  style: TextStyle(
                      color: Colors.white,
                      fontSize: 10,
                      fontWeight: FontWeight.w700)),
            ],
          ),
        ),
      );
}

/// Where the file comes from. Two options, because those are the two that
/// exist — a list with one real choice on it is a tap wasted.
class _SourceSheet extends StatelessWidget {
  const _SourceSheet();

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
          _SourceOption(
            icon: Icons.photo_camera_rounded,
            title: 'Take a photo',
            subtitle: 'Use the camera now',
            onTap: () => Navigator.of(context).pop(ImageSource.camera),
          ),
          const SizedBox(height: 10),
          _SourceOption(
            icon: Icons.photo_library_rounded,
            title: 'Choose from gallery',
            subtitle: 'Pick one or several',
            onTap: () => Navigator.of(context).pop(ImageSource.gallery),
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

class _SourceOption extends StatelessWidget {
  const _SourceOption({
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

/// Choosing the teaser. Strongly recommended for anything gated: a locked post
/// with no preview is an empty box, and nobody taps an empty box.
class _PreviewPicker extends StatelessWidget {
  const _PreviewPicker({
    required this.drafts,
    required this.selectedIndex,
    required this.onSelect,
  });

  final List<DraftMedia> drafts;
  final int? selectedIndex;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    if (drafts.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Teaser image', style: AppTextStyles.label.copyWith(fontSize: 15)),
        const SizedBox(height: 4),
        Text(
          'Shown blurred behind the lock. Without one, people see a blank card.',
          style: AppTextStyles.caption,
        ),
        const SizedBox(height: 10),
        SizedBox(
          height: 72,
          child: ListView.builder(
            scrollDirection: Axis.horizontal,
            itemCount: drafts.length,
            itemBuilder: (_, i) {
              final selected = selectedIndex == i;
              return GestureDetector(
                onTap: () => onSelect(i),
                child: Container(
                  width: 64,
                  margin: const EdgeInsets.only(right: 8),
                  clipBehavior: Clip.antiAlias,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: selected ? AppColors.rose : AppColors.fieldBorder,
                      width: selected ? 2 : 1,
                    ),
                  ),
                  child: Image.file(drafts[i].file, fit: BoxFit.cover),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}

class _VisibilityOption extends StatelessWidget {
  const _VisibilityOption({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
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
              Icon(icon,
                  size: 20,
                  color: selected ? AppColors.rose : AppColors.textSecondary),
              const SizedBox(width: 12),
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
              if (selected)
                const Icon(Icons.check_circle_rounded,
                    color: AppColors.rose, size: 20),
            ],
          ),
        ),
      );
}

class _PriceRow extends StatelessWidget {
  const _PriceRow({required this.price, required this.onChanged});

  final int price;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) => Container(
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
                  Text('Price',
                      style: AppTextStyles.body
                          .copyWith(fontWeight: FontWeight.w700)),
                  Text('Whole credits only', style: AppTextStyles.caption),
                ],
              ),
            ),
            IconButton(
              onPressed: price <= 1 ? null : () => onChanged(price - 10),
              icon: const Icon(Icons.remove_circle_outline_rounded),
              color: AppColors.textSecondary,
            ),
            Text('$price',
                style: AppTextStyles.body
                    .copyWith(fontWeight: FontWeight.w800, fontSize: 17)),
            IconButton(
              onPressed: () => onChanged(price + 10),
              icon: const Icon(Icons.add_circle_outline_rounded),
              color: AppColors.rose,
            ),
          ],
        ),
      );
}
