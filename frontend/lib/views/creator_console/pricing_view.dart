import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/provider_console_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/gradient_button.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/creator_model.dart';

/// The rate card, plus the per-feature access rules.
///
/// Two constraints shape the controls rather than the copy. Prices are **whole
/// credits** — a stepper, not a decimal field, because a fractional rate would
/// not fail loudly at save time, it would fail at every billing tick. And `0`
/// is a real price meaning free, so the field says "Free" at zero instead of
/// showing "0/min", which reads like a bug.
///
/// If the product moves rate-setting to the admin team, this screen becomes
/// read-only through a single flag — the creator still sees exactly what they
/// earn, they simply cannot type a number the server would ignore.
class PricingView extends StatefulWidget {
  const PricingView({super.key});

  @override
  State<PricingView> createState() => _PricingViewState();
}

class _PricingViewState extends State<PricingView> {
  final ProviderConsoleController _console =
      Get.find<ProviderConsoleController>();

  late int _audio;
  late int _video;
  late int _chat;
  late int _weekly;
  late Map<String, String> _access;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    _seed();
  }

  void _seed() {
    final profile = _console.profile.value;
    if (profile == null) return;
    _audio = profile.pricing.audioPerMinute;
    _video = profile.pricing.videoPerMinute;
    _chat = profile.pricing.chatPerMinute;
    _weekly = profile.pricing.subscriptionWeekly;
    _access = Map<String, String>.from(profile.accessRules);
    _ready = true;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Rates & access',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: Obx(() {
        final profile = _console.profile.value;
        if (profile == null) return const LoadingState(height: 400);
        if (!_ready) _seed();

        return ListView(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
          children: [
            if (!_console.canEditPricing) const _AdminManagedNotice(),
            Text(
              'A price change never affects anything already running. Live '
              'calls and chat sessions keep the rate they started on, and '
              'subscriptions and post unlocks keep the price they were bought '
              'at.',
              style: AppTextStyles.caption,
            ),
            const SizedBox(height: 20),
            _PriceStepper(
              icon: Icons.call_rounded,
              label: 'Audio call',
              unit: 'per minute',
              value: _audio,
              enabled: _console.canEditPricing,
              onChanged: (v) => setState(() => _audio = v),
            ),
            _PriceStepper(
              icon: Icons.videocam_rounded,
              label: 'Video call',
              unit: 'per minute',
              value: _video,
              enabled: _console.canEditPricing,
              onChanged: (v) => setState(() => _video = v),
            ),
            _PriceStepper(
              icon: Icons.chat_bubble_rounded,
              label: 'Chat',
              unit: 'per minute',
              value: _chat,
              enabled: _console.canEditPricing,
              onChanged: (v) => setState(() => _chat = v),
            ),
            _PriceStepper(
              icon: Icons.workspace_premium_rounded,
              label: 'Subscription',
              unit: 'per week',
              value: _weekly,
              step: 10,
              enabled: _console.canEditPricing,
              onChanged: (v) => setState(() => _weekly = v),
            ),
            const SizedBox(height: 24),
            Text('Who can reach you',
                style: AppTextStyles.label.copyWith(fontSize: 15)),
            const SizedBox(height: 6),
            Text(
              'Subscribers-only means someone must hold an active weekly '
              'subscription before they can start it.',
              style: AppTextStyles.caption,
            ),
            const SizedBox(height: 12),
            _AccessRow(
              label: 'Audio calls',
              value: _access['audio'] ?? 'open',
              onChanged: (v) => setState(() => _access['audio'] = v),
            ),
            _AccessRow(
              label: 'Video calls',
              value: _access['video'] ?? 'open',
              onChanged: (v) => setState(() => _access['video'] = v),
            ),
            _AccessRow(
              label: 'Chat',
              value: _access['chat'] ?? 'open',
              onChanged: (v) => setState(() => _access['chat'] = v),
            ),
            const SizedBox(height: 28),
            GradientButton(
              label: 'Save',
              loading: _console.saving.value,
              onPressed: _save,
            ),
          ],
        );
      }),
    );
  }

  Future<void> _save() async {
    String? error;
    if (_console.canEditPricing) {
      error = await _console.savePricing(
        CreatorPricing(
          audioPerMinute: _audio,
          videoPerMinute: _video,
          chatPerMinute: _chat,
          subscriptionWeekly: _weekly,
        ),
      );
    }
    error ??= await _console.saveAccess(
      audio: _access['audio'],
      video: _access['video'],
      chat: _access['chat'],
    );

    if (!mounted) return;
    if (error != null) {
      AppSnackbar.error(context, error);
    } else {
      AppSnackbar.success(context, 'Saved');
      Navigator.of(context).pop();
    }
  }
}

class _AdminManagedNotice extends StatelessWidget {
  const _AdminManagedNotice();

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(bottom: 16),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.violet.withOpacity(0.08),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Row(
          children: [
            const Icon(Icons.admin_panel_settings_outlined,
                size: 20, color: AppColors.violet),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                'Your rates are set by the admin team. You can still choose '
                'who is allowed to reach you.',
                style: AppTextStyles.caption,
              ),
            ),
          ],
        ),
      );
}

class _PriceStepper extends StatelessWidget {
  const _PriceStepper({
    required this.icon,
    required this.label,
    required this.unit,
    required this.value,
    required this.onChanged,
    this.enabled = true,
    this.step = 1,
  });

  final IconData icon;
  final String label;
  final String unit;
  final int value;
  final ValueChanged<int> onChanged;
  final bool enabled;
  final int step;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        children: [
          Container(
            height: 40,
            width: 40,
            decoration: BoxDecoration(
              color: AppColors.rose.withOpacity(0.1),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, size: 19, color: AppColors.rose),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                Text(
                  value <= 0 ? 'Free' : '$value credits $unit',
                  style: AppTextStyles.caption,
                ),
              ],
            ),
          ),
          if (enabled) ...[
            _Round(
              icon: Icons.remove_rounded,
              onTap: value <= 0 ? null : () => onChanged(value - step),
            ),
            SizedBox(
              width: 44,
              child: Text(
                '$value',
                textAlign: TextAlign.center,
                style: AppTextStyles.body
                    .copyWith(fontWeight: FontWeight.w800, fontSize: 17),
              ),
            ),
            _Round(
              icon: Icons.add_rounded,
              onTap: () => onChanged(value + step),
            ),
          ] else
            Text(
              value <= 0 ? 'Free' : '$value',
              style: AppTextStyles.body
                  .copyWith(fontWeight: FontWeight.w800, fontSize: 17),
            ),
        ],
      ),
    );
  }
}

class _Round extends StatelessWidget {
  const _Round({required this.icon, required this.onTap});
  final IconData icon;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          height: 34,
          width: 34,
          decoration: BoxDecoration(
            color: onTap == null ? AppColors.field : AppColors.field,
            borderRadius: BorderRadius.circular(11),
          ),
          child: Icon(
            icon,
            size: 18,
            color: onTap == null
                ? AppColors.textSecondary.withOpacity(0.4)
                : AppColors.textPrimary,
          ),
        ),
      );
}

class _AccessRow extends StatelessWidget {
  const _AccessRow({
    required this.label,
    required this.value,
    required this.onChanged,
  });

  final String label;
  final String value;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final subscribersOnly = value == 'subscribers_only';
    // Material, not a coloured Container: a SwitchListTile paints its splash on
    // the nearest Material ancestor and a DecoratedBox in between swallows it.
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          child: SwitchListTile.adaptive(
            contentPadding: EdgeInsets.zero,
            activeColor: AppColors.rose,
            value: subscribersOnly,
            onChanged: (v) => onChanged(v ? 'subscribers_only' : 'open'),
            title: Text(label,
                style:
                    AppTextStyles.body.copyWith(fontWeight: FontWeight.w700)),
            subtitle: Text(
              subscribersOnly ? 'Subscribers only' : 'Anyone with credits',
              style: AppTextStyles.caption,
            ),
          ),
        ),
      ),
    );
  }
}
