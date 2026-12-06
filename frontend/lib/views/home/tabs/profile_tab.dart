import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../controllers/auth_controller.dart';
import '../../../controllers/notifications_controller.dart';
import '../../../controllers/provider_console_controller.dart';
import '../../../core/network/api_exception.dart';
import '../../../core/constants/app_branding.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/theme/theme_controller.dart';
import '../../../core/widgets/remote_image.dart';
import '../../../data/models/user_model.dart';
import '../../../data/repositories/media_repository.dart';
import '../../auth/phone_view.dart';
import '../../call/call_history_view.dart';
import '../../creator_console/edit_profile_view.dart';
import '../../notifications/notifications_view.dart';
import '../../profile/blocked_profiles_view.dart';
import '../../profile/user_edit_profile_view.dart';

/// Account screen — shows the signed-in user (real data from the login
/// response) and account actions including sign out.
class ProfileTab extends StatelessWidget {
  const ProfileTab({super.key});

  Future<void> _logout(BuildContext context) async {
    final confirmed = await showModalBottomSheet<bool>(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => const _LogoutSheet(),
    );
    if (confirmed != true) return;

    await Get.find<AuthController>().logout();
    Get.offAll(() => const PhoneView());
  }

  /// The sheet runs the deletion itself so it can show progress and keep a
  /// refusal (a pending withdrawal, a live call) on screen next to the button.
  Future<void> _deleteAccount(BuildContext context) async {
    final deleted = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => const _DeleteAccountSheet(),
    );
    if (deleted == true) Get.offAll(() => const PhoneView());
  }

  /// Pull-to-refresh, for both roles. The account on this screen is the one
  /// cached from sign-in, so nothing on it ever changes on its own — a name
  /// edited on another device, or a creator's own edit from the Studio, only
  /// lands here when something asks the server again.
  Future<void> _refresh() async {
    await Get.find<AuthController>().refreshAccount();
    // A creator's display name and photo live on ServiceProviderProfile rather
    // than the account, so hers is a second read. Guarded: a member has no
    // console registered at all.
    if (Get.isRegistered<ProviderConsoleController>()) {
      await Get.find<ProviderConsoleController>().load();
    }
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      bottom: false,
      child: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: _refresh,
        // Obx, so a refreshed account actually redraws rather than sitting
        // there looking identical until the tab is rebuilt for another reason.
        child: Obx(() {
          final user = Get.find<AuthController>().user.value;
          // A creator's profile is editable (`PATCH /api/provider/me`); a
          // member's name and number come from sign-in and there is no endpoint
          // to change them, so the row stays inert for them rather than opening
          // a screen that could not save.
          final isCreator = user?.isServiceProvider ?? false;

          return ListView(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 120),
            // Short content still has to be draggable or the gesture never
            // reaches the refresh indicator.
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              Text('Profile', style: AppTextStyles.heading),
              const SizedBox(height: 20),
              Container(
                padding: const EdgeInsets.all(22),
                decoration: BoxDecoration(
                  gradient: AppColors.auroraGradient,
                  borderRadius: BorderRadius.circular(28),
                  boxShadow: [
                    BoxShadow(
                      color: AppColors.rose.withOpacity(0.3),
                      blurRadius: 26,
                      offset: const Offset(0, 14),
                    ),
                  ],
                ),
                child: Row(
                  children: [
                    _ProfileAvatar(user: user),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            user?.name ?? '${AppBranding.appName} member',
                            style: AppTextStyles.wordmark.copyWith(
                              fontSize: 22,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 4),
                          Text(
                            // Phone is the identifier for a mobile account;
                            // email is optional and often null.
                            user?.handle ?? '',
                            style: TextStyle(
                              color: Colors.white.withOpacity(0.9),
                              fontSize: 13,
                              fontWeight: FontWeight.w500,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 28),
              _SectionCard(
                children: [
                  _Row(
                    icon: Icons.person_outline_rounded,
                    label: 'Edit profile',
                    onTap: () => Get.to(() => isCreator
                        ? const EditProfileView()
                        : const UserEditProfileView()),
                  ),
                  _Row(
                    icon: Icons.call_outlined,
                    label: 'Call history',
                    onTap: () => Get.to(() => const CallHistoryView()),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              const _AppearanceCard(),
              const SizedBox(height: 16),
              _SectionCard(
                children: [
                  Obx(() => _Row(
                        icon: Icons.notifications_none_rounded,
                        label: 'Notifications',
                        badge: Get.isRegistered<NotificationsController>()
                            ? Get.find<NotificationsController>().unread.value
                            : 0,
                        onTap: () => Get.to(() => const NotificationsView()),
                      )),
                  _Row(
                    icon: Icons.block_rounded,
                    label: 'Blocked profiles',
                    onTap: () => Get.to(() => const BlockedProfilesView()),
                  ),
                  _Row(
                    icon: Icons.lock_outline_rounded,
                    label: 'Privacy & safety',
                  ),
                  _Row(
                    icon: Icons.help_outline_rounded,
                    label: 'Help & support',
                  ),
                ],
              ),
              const SizedBox(height: 24),
              _LogoutButton(onTap: () => _logout(context)),
              const SizedBox(height: 8),
              Center(
                child: TextButton(
                  onPressed: () => _deleteAccount(context),
                  child: Text(
                    'Delete account',
                    style: AppTextStyles.subheading.copyWith(
                      color: AppColors.error,
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Center(
                child: Text(
                  '${AppBranding.appName} · v1.0.0',
                  style: AppTextStyles.subheading.copyWith(fontSize: 12),
                ),
              ),
            ],
          );
        }),
      ),
    );
  }
}

/// Theme, chosen in place: three answers to one question, so a segmented
/// switch rather than a screen of radio buttons.
class _AppearanceCard extends StatelessWidget {
  const _AppearanceCard();

  static const _options = [
    (mode: ThemeMode.system, icon: Icons.brightness_auto_rounded, label: 'System'),
    (mode: ThemeMode.light, icon: Icons.light_mode_rounded, label: 'Light'),
    (mode: ThemeMode.dark, icon: Icons.dark_mode_rounded, label: 'Dark'),
  ];

  @override
  Widget build(BuildContext context) {
    final theme = Get.find<ThemeController>();
    final still = MediaQuery.of(context).disableAnimations;
    return _SectionCard(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    height: 40,
                    width: 40,
                    decoration: BoxDecoration(color: AppColors.field, borderRadius: BorderRadius.circular(12)),
                    child: Icon(Icons.palette_outlined, size: 20, color: AppColors.rose),
                  ),
                  const SizedBox(width: 14),
                  Text('Appearance', style: AppTextStyles.body),
                ],
              ),
              const SizedBox(height: 16),
              Obx(() {
                final active = _options.indexWhere((o) => o.mode == theme.mode.value);
                return Container(
                  height: 48,
                  padding: const EdgeInsets.all(4),
                  decoration: BoxDecoration(color: AppColors.field, borderRadius: BorderRadius.circular(16)),
                  child: LayoutBuilder(builder: (_, box) {
                    final slot = box.maxWidth / _options.length;
                    return Stack(
                      fit: StackFit.expand,
                      children: [
                        AnimatedPositioned(
                          duration: still ? Duration.zero : const Duration(milliseconds: 420),
                          curve: const Cubic(0.34, 1.3, 0.64, 1),
                          left: slot * active,
                          top: 0,
                          bottom: 0,
                          width: slot,
                          child: DecoratedBox(
                            decoration: BoxDecoration(
                              color: AppColors.surface,
                              borderRadius: BorderRadius.circular(12),
                              boxShadow: [
                                BoxShadow(color: AppColors.plum.withValues(alpha: 0.12), blurRadius: 10, offset: const Offset(0, 3)),
                              ],
                            ),
                          ),
                        ),
                        Row(
                          children: [
                            for (var i = 0; i < _options.length; i++)
                              Expanded(
                                child: Semantics(
                                  button: true,
                                  selected: i == active,
                                  label: '${_options[i].label} theme',
                                  excludeSemantics: true,
                                  child: GestureDetector(
                                    behavior: HitTestBehavior.opaque,
                                    onTapUp: (d) => theme.set(_options[i].mode, origin: d.globalPosition),
                                    child: Row(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      children: [
                                        Icon(_options[i].icon,
                                            size: 16, color: i == active ? AppColors.roseText : AppColors.textSecondary),
                                        const SizedBox(width: 6),
                                        Text(
                                          _options[i].label,
                                          style: TextStyle(
                                            fontSize: 13,
                                            fontWeight: FontWeight.w600,
                                            color: i == active ? AppColors.roseText : AppColors.textSecondary,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ],
                    );
                  }),
                );
              }),
            ],
          ),
        ),
      ],
    );
  }
}

class _SectionCard extends StatelessWidget {
  const _SectionCard({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(22),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withOpacity(0.04),
            blurRadius: 14,
            offset: const Offset(0, 6),
          ),
        ],
      ),
      child: Column(children: children),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({
    required this.icon,
    required this.label,
    this.onTap,
    this.badge = 0,
  });
  final IconData icon;
  final String label;
  final VoidCallback? onTap;

  /// An unread count beside the chevron; hidden at 0.
  final int badge;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(22),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
        child: Row(
          children: [
            Container(
              height: 40,
              width: 40,
              decoration: BoxDecoration(
                color: AppColors.field,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, size: 20, color: AppColors.rose),
            ),
            const SizedBox(width: 14),
            Expanded(child: Text(label, style: AppTextStyles.body)),
            if (badge > 0)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(
                  color: AppColors.rose,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  badge > 99 ? '99+' : '$badge',
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w800,
                    fontSize: 12,
                  ),
                ),
              ),
            Icon(
              Icons.chevron_right_rounded,
              color: AppColors.textSecondary,
            ),
          ],
        ),
      ),
    );
  }
}

class _LogoutButton extends StatelessWidget {
  const _LogoutButton({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 18),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: AppColors.error.withOpacity(0.4)),
          ),
          child: const Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(Icons.logout_rounded, color: AppColors.error, size: 20),
              SizedBox(width: 10),
              Text(
                'Log out',
                style: TextStyle(
                  color: AppColors.error,
                  fontWeight: FontWeight.w700,
                  fontSize: 15,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _LogoutSheet extends StatelessWidget {
  const _LogoutSheet();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 28),
      decoration: BoxDecoration(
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
          const SizedBox(height: 22),
          Text('Log out?', style: AppTextStyles.heading),
          const SizedBox(height: 8),
          Text(
            'You\'ll need to sign in again to continue.',
            textAlign: TextAlign.center,
            style: AppTextStyles.subheading,
          ),
          const SizedBox(height: 24),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () => Navigator.of(context).pop(false),
                  style: OutlinedButton.styleFrom(
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    side: BorderSide(color: AppColors.divider),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(16),
                    ),
                  ),
                  child: Text(
                    'Cancel',
                    style: TextStyle(
                      color: AppColors.textPrimary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: ElevatedButton(
                  onPressed: () => Navigator.of(context).pop(true),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.error,
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    elevation: 0,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(16),
                    ),
                  ),
                  child: const Text(
                    'Log out',
                    style: TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _DeleteAccountSheet extends StatefulWidget {
  const _DeleteAccountSheet();

  @override
  State<_DeleteAccountSheet> createState() => _DeleteAccountSheetState();
}

class _DeleteAccountSheetState extends State<_DeleteAccountSheet> {
  bool _busy = false;
  String? _error;

  Future<void> _confirm() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await Get.find<AuthController>().deleteAccount();
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 28),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      child: SafeArea(
        top: false,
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
            const SizedBox(height: 22),
            Text('Delete your account?', style: AppTextStyles.heading),
            const SizedBox(height: 8),
            Text(
              'This is permanent. Your profile, photos and posts are removed, '
              'and any coins left in your wallet are lost. Signing up again '
              'with this number creates a new, empty account.',
              textAlign: TextAlign.center,
              style: AppTextStyles.subheading,
            ),
            if (_error != null) ...[
              const SizedBox(height: 14),
              Text(
                _error!,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: AppColors.error,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
            const SizedBox(height: 24),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed:
                        _busy ? null : () => Navigator.of(context).pop(false),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      side: BorderSide(color: AppColors.divider),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                      ),
                    ),
                    child: Text(
                      'Cancel',
                      style: TextStyle(
                        color: AppColors.textPrimary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: ElevatedButton(
                    onPressed: _busy ? null : _confirm,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.error,
                      disabledBackgroundColor: AppColors.error.withOpacity(0.5),
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      elevation: 0,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(16),
                      ),
                    ),
                    child: _busy
                        ? const SizedBox(
                            height: 18,
                            width: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Text(
                            'Delete',
                            style: TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// Resolves the signed-in account's `profilePhotoId` to a presigned URL and
/// renders it inside the same white ring the hero card always had — same
/// resolve-by-id, cache-by-id convention as every other avatar in the app.
/// Falls back to [RemoteImage]'s own monogram while there is no photo, or
/// while one is still resolving.
class _ProfileAvatar extends StatefulWidget {
  const _ProfileAvatar({required this.user});

  final UserModel? user;

  @override
  State<_ProfileAvatar> createState() => _ProfileAvatarState();
}

class _ProfileAvatarState extends State<_ProfileAvatar> {
  String? _url;

  @override
  void initState() {
    super.initState();
    _resolve();
  }

  @override
  void didUpdateWidget(covariant _ProfileAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.user?.profilePhotoId != widget.user?.profilePhotoId) {
      _url = null;
      _resolve();
    }
  }

  Future<void> _resolve() async {
    final id = widget.user?.profilePhotoId;
    if (id == null || id.isEmpty) return;
    try {
      final ref = await Get.find<MediaRepository>().viewUrl(id);
      if (mounted) setState(() => _url = ref.url.isEmpty ? null : ref.url);
    } catch (_) {
      // No photo set, or it's gone — the monogram fallback is enough.
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 72,
      width: 72,
      padding: const EdgeInsets.all(2),
      decoration: const BoxDecoration(
        shape: BoxShape.circle,
        border: Border.fromBorderSide(
          BorderSide(color: Colors.white, width: 2),
        ),
      ),
      child: RemoteImage(
        url: _url,
        cacheKey: widget.user?.profilePhotoId,
        width: 68,
        height: 68,
        borderRadius: BorderRadius.circular(34),
        fallbackInitials: widget.user?.initials,
      ),
    );
  }
}
