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
  late List<PricingTimeSlot> _timeSlots;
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
    _timeSlots = List<PricingTimeSlot>.from(profile.pricing.timeSlots);
    _ready = true;
  }

  bool get _scheduleDirty {
    final saved = _console.profile.value?.pricing.timeSlots ?? const [];
    if (saved.length != _timeSlots.length) return true;
    for (var i = 0; i < saved.length; i++) {
      final a = saved[i];
      final b = _timeSlots[i];
      if (a.startMinute != b.startMinute ||
          a.endMinute != b.endMinute ||
          a.audioPerMinute != b.audioPerMinute ||
          a.videoPerMinute != b.videoPerMinute ||
          a.chatPerMinute != b.chatPerMinute) {
        return true;
      }
    }
    return false;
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
            const SizedBox(height: 24),
            Text('Time-of-day pricing',
                style: AppTextStyles.label.copyWith(fontSize: 15)),
            const SizedBox(height: 6),
            Text(
              'Charge a different rate for a window of the day — for '
              'example, a premium rate from 10:00–12:00. Anything outside a '
              'window uses the flat rates above. Times are UTC, and a call '
              'or chat already in progress keeps the rate it started on.',
              style: AppTextStyles.caption,
            ),
            const SizedBox(height: 12),
            if (_timeSlots.isEmpty)
              const EmptyState(
                icon: Icons.schedule_rounded,
                title: 'No time-of-day pricing',
                message: 'Your flat rates apply all day, every day.',
                compact: true,
              )
            else
              ..._timeSlots.asMap().entries.map(
                    (e) => _TimeSlotCard(
                      slot: e.value,
                      enabled: _console.canEditPricing,
                      onEdit: () => _editSlot(e.key),
                      onDelete: () =>
                          setState(() => _timeSlots.removeAt(e.key)),
                    ),
                  ),
            if (_console.canEditPricing) ...[
              const SizedBox(height: 4),
              _AddSlotButton(onTap: () => _editSlot(null)),
            ],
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
    if (error == null && _console.canEditPricing && _scheduleDirty) {
      error = await _console.savePricingSchedule(_timeSlots);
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

  /// Opens the slot editor. [index] is null when adding; editing seeds the
  /// sheet from the existing slot and removes it from the overlap check
  /// against itself.
  Future<void> _editSlot(int? index) async {
    final existing = index == null ? null : _timeSlots[index];
    final result = await showModalBottomSheet<PricingTimeSlot>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _TimeSlotSheet(initial: existing),
    );
    if (result == null) return;

    final others = [..._timeSlots];
    if (index != null) others.removeAt(index);
    if (others.any((s) => s.overlaps(result))) {
      if (mounted) {
        AppSnackbar.error(
          context,
          'That overlaps another time slot. Adjust the start or end time.',
        );
      }
      return;
    }

    setState(() {
      if (index == null) {
        _timeSlots.add(result);
      } else {
        _timeSlots[index] = result;
      }
      _timeSlots.sort((a, b) => a.startMinute.compareTo(b.startMinute));
    });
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
                  value <= 0 ? 'Free' : '$value coins $unit',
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
              subscribersOnly ? 'Subscribers only' : 'Anyone with coins',
              style: AppTextStyles.caption,
            ),
          ),
        ),
      ),
    );
  }
}

class _TimeSlotCard extends StatelessWidget {
  const _TimeSlotCard({
    required this.slot,
    required this.enabled,
    required this.onEdit,
    required this.onDelete,
  });

  final PricingTimeSlot slot;
  final bool enabled;
  final VoidCallback onEdit;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final overrides = <String>[
      if (slot.audioPerMinute != null) 'Audio ${slot.audioPerMinute}',
      if (slot.videoPerMinute != null) 'Video ${slot.videoPerMinute}',
      if (slot.chatPerMinute != null) 'Chat ${slot.chatPerMinute}',
    ];
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          Container(
            height: 40,
            width: 40,
            decoration: BoxDecoration(
              color: AppColors.violet.withOpacity(0.1),
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Icon(Icons.schedule_rounded,
                size: 19, color: AppColors.violet),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(slot.rangeLabel,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700)),
                Text(
                  overrides.isEmpty
                      ? 'No overrides set'
                      : overrides.join(' · '),
                  style: AppTextStyles.caption,
                ),
              ],
            ),
          ),
          if (enabled) ...[
            _Round(icon: Icons.edit_rounded, onTap: onEdit),
            const SizedBox(width: 8),
            _Round(icon: Icons.close_rounded, onTap: onDelete),
          ],
        ],
      ),
    );
  }
}

class _AddSlotButton extends StatelessWidget {
  const _AddSlotButton({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(16),
        child: InkWell(
          borderRadius: BorderRadius.circular(16),
          onTap: onTap,
          child: const Padding(
            padding: EdgeInsets.symmetric(vertical: 14),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(Icons.add_rounded, size: 18, color: AppColors.rose),
                SizedBox(width: 8),
                Text('Add time slot',
                    style: TextStyle(
                        color: AppColors.rose, fontWeight: FontWeight.w700)),
              ],
            ),
          ),
        ),
      );
}

/// Add/edit sheet for one [PricingTimeSlot]. Start and end are picked with
/// the platform time picker, forced to 24-hour display and read back as raw
/// hour/minute — `TimeOfDay` carries no timezone of its own, so the two
/// numbers are taken directly as UTC minute-of-day rather than run through
/// any local-time conversion. The alternative (converting through the
/// device's local zone) is exactly the bug this would introduce: a creator
/// in IST setting "10:00" would silently schedule 04:30 UTC.
class _TimeSlotSheet extends StatefulWidget {
  const _TimeSlotSheet({this.initial});
  final PricingTimeSlot? initial;

  @override
  State<_TimeSlotSheet> createState() => _TimeSlotSheetState();
}

class _TimeSlotSheetState extends State<_TimeSlotSheet> {
  late int _startMinute;
  late int _endMinute;
  late bool _throughMidnight;

  late bool _audioOn;
  late int _audioValue;
  late bool _videoOn;
  late int _videoValue;
  late bool _chatOn;
  late int _chatValue;

  @override
  void initState() {
    super.initState();
    final i = widget.initial;
    _startMinute = i?.startMinute ?? 10 * 60;
    _throughMidnight = i?.endMinute == 1440;
    _endMinute = _throughMidnight ? 23 * 60 + 59 : (i?.endMinute ?? 12 * 60);
    _audioOn = i?.audioPerMinute != null;
    _audioValue = i?.audioPerMinute ?? 0;
    _videoOn = i?.videoPerMinute != null;
    _videoValue = i?.videoPerMinute ?? 0;
    _chatOn = i?.chatPerMinute != null;
    _chatValue = i?.chatPerMinute ?? 0;
  }

  bool get _valid {
    final effectiveEnd = _throughMidnight ? 1440 : _endMinute;
    return effectiveEnd > _startMinute && (_audioOn || _videoOn || _chatOn);
  }

  Future<void> _pickTime({required bool isStart}) async {
    final current =
        isStart ? _startMinute : (_throughMidnight ? 23 * 60 + 59 : _endMinute);
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: current ~/ 60, minute: current % 60),
      helpText: isStart ? 'Start time (UTC)' : 'End time (UTC)',
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(alwaysUse24HourFormat: true),
        child: child!,
      ),
    );
    if (picked == null) return;
    setState(() {
      final minute = picked.hour * 60 + picked.minute;
      if (isStart) {
        _startMinute = minute;
      } else {
        _endMinute = minute;
      }
    });
  }

  void _submit() {
    Navigator.of(context).pop(PricingTimeSlot(
      startMinute: _startMinute,
      endMinute: _throughMidnight ? 1440 : _endMinute,
      audioPerMinute: _audioOn ? _audioValue : null,
      videoPerMinute: _videoOn ? _videoValue : null,
      chatPerMinute: _chatOn ? _chatValue : null,
    ));
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding:
          EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
        decoration: const BoxDecoration(
          color: AppColors.background,
          borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  height: 4,
                  width: 44,
                  margin: const EdgeInsets.only(bottom: 18),
                  decoration: BoxDecoration(
                    color: AppColors.divider,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
              ),
              Text(widget.initial == null ? 'Add time slot' : 'Edit time slot',
                  style: AppTextStyles.heading.copyWith(fontSize: 20)),
              const SizedBox(height: 4),
              Text('The same window every day, in UTC.',
                  style: AppTextStyles.caption),
              const SizedBox(height: 18),
              Row(
                children: [
                  Expanded(
                    child: _TimeField(
                      label: 'Start',
                      value: PricingTimeSlot.formatMinute(_startMinute),
                      onTap: () => _pickTime(isStart: true),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: _TimeField(
                      label: 'End',
                      value: _throughMidnight
                          ? '24:00'
                          : PricingTimeSlot.formatMinute(_endMinute),
                      onTap: _throughMidnight
                          ? null
                          : () => _pickTime(isStart: false),
                    ),
                  ),
                ],
              ),
              Row(
                children: [
                  Switch.adaptive(
                    value: _throughMidnight,
                    activeColor: AppColors.rose,
                    onChanged: (v) => setState(() => _throughMidnight = v),
                  ),
                  const SizedBox(width: 2),
                  Expanded(
                    child: Text('Runs through midnight',
                        style: AppTextStyles.body.copyWith(fontSize: 13)),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              Text('Rates during this window',
                  style: AppTextStyles.label.copyWith(fontSize: 14)),
              const SizedBox(height: 4),
              Text(
                'Turn on at least one. Anything left off keeps its flat rate.',
                style: AppTextStyles.caption,
              ),
              const SizedBox(height: 10),
              _OverrideStepper(
                icon: Icons.call_rounded,
                label: 'Audio call',
                on: _audioOn,
                value: _audioValue,
                onToggle: (v) => setState(() => _audioOn = v),
                onChanged: (v) => setState(() => _audioValue = v),
              ),
              _OverrideStepper(
                icon: Icons.videocam_rounded,
                label: 'Video call',
                on: _videoOn,
                value: _videoValue,
                onToggle: (v) => setState(() => _videoOn = v),
                onChanged: (v) => setState(() => _videoValue = v),
              ),
              _OverrideStepper(
                icon: Icons.chat_bubble_rounded,
                label: 'Chat',
                on: _chatOn,
                value: _chatValue,
                onToggle: (v) => setState(() => _chatOn = v),
                onChanged: (v) => setState(() => _chatValue = v),
              ),
              const SizedBox(height: 20),
              GradientButton(
                label: widget.initial == null ? 'Add slot' : 'Save slot',
                onPressed: _valid ? _submit : null,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TimeField extends StatelessWidget {
  const _TimeField({required this.label, required this.value, this.onTap});

  final String label;
  final String value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Material(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: AppTextStyles.caption),
                const SizedBox(height: 2),
                Text(value,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w800, fontSize: 17)),
              ],
            ),
          ),
        ),
      );
}

class _OverrideStepper extends StatelessWidget {
  const _OverrideStepper({
    required this.icon,
    required this.label,
    required this.on,
    required this.value,
    required this.onToggle,
    required this.onChanged,
  });

  final IconData icon;
  final String label;
  final bool on;
  final int value;
  final ValueChanged<bool> onToggle;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: AppColors.field,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        children: [
          Switch.adaptive(
            value: on,
            activeColor: AppColors.rose,
            onChanged: onToggle,
          ),
          Icon(icon,
              size: 18,
              color: on
                  ? AppColors.rose
                  : AppColors.textSecondary.withOpacity(0.5)),
          const SizedBox(width: 10),
          Expanded(
            child: Text(label,
                style: AppTextStyles.body
                    .copyWith(fontWeight: FontWeight.w700, fontSize: 14)),
          ),
          if (on) ...[
            _Round(
                icon: Icons.remove_rounded,
                onTap: value <= 0 ? null : () => onChanged(value - 1)),
            SizedBox(
              width: 36,
              child: Text('$value',
                  textAlign: TextAlign.center,
                  style:
                      AppTextStyles.body.copyWith(fontWeight: FontWeight.w800)),
            ),
            _Round(icon: Icons.add_rounded, onTap: () => onChanged(value + 1)),
          ] else
            Text('Off', style: AppTextStyles.caption),
        ],
      ),
    );
  }
}
