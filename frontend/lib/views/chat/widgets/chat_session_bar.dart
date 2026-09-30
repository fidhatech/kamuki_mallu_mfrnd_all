import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../controllers/chat_thread_controller.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../data/models/chat_model.dart';
import '../../../core/utils/billing_units.dart';

/// The strip under the app bar that says what this conversation is costing.
///
/// It has four states, and each one exists because of a real behaviour of the
/// backend rather than for decoration:
///
/// * **Free** — `chatPerMinute: 0` means no session and no billing at all. A
///   "0/min · 0 minutes billed" banner here would look broken, so it says
///   "Free" and nothing else.
/// * **Not started** — reading old messages is free; a session is a deliberate
///   act, never something the screen starts on your behalf.
/// * **Live** — `minutesBilled` and `payerBalance` come straight off the
///   billing tick. The first minute is charged one minute *after* the session
///   starts, so this must not show "1 min" the moment it opens.
/// * **Ended** — with the reason, and a top-up route when the wallet ran dry.
class ChatSessionBar extends StatelessWidget {
  const ChatSessionBar({
    super.key,
    required this.controller,
    required this.onStart,
    required this.onEnd,
    required this.onTopUp,
    required this.onSubscribe,
  });

  final ChatThreadController controller;
  final VoidCallback onStart;
  final VoidCallback onEnd;
  final VoidCallback onTopUp;
  final VoidCallback onSubscribe;

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      if (controller.needsSubscription.value) {
        return _Bar(
          tone: _Tone.brand,
          icon: Icons.workspace_premium_rounded,
          title: 'Subscribers only',
          subtitle: '${controller.peerName} keeps chat for subscribers.',
          actionLabel: 'Subscribe',
          onAction: onSubscribe,
        );
      }

      if (controller.needsTopUp.value) {
        return _Bar(
          tone: _Tone.warning,
          icon: Icons.account_balance_wallet_rounded,
          title: 'Out of coins',
          subtitle: controller.minutesBilled.value > 0
              ? 'Session ended after ${billedTime(controller.minutesBilled.value * controller.blockSeconds.value)} · '
                  '${controller.spentThisSession} coins'
              : 'Add coins to start a session.',
          actionLabel: 'Top up',
          onAction: onTopUp,
        );
      }

      if (controller.isFree) {
        return const _Bar(
          tone: _Tone.neutral,
          icon: Icons.chat_bubble_outline_rounded,
          title: 'Free',
          subtitle: 'This creator doesn\'t charge for chat.',
        );
      }

      switch (controller.sessionState.value) {
        case ChatSessionState.live:
          return _LiveBar(controller: controller, onEnd: onEnd);
        case ChatSessionState.starting:
          return _Bar(
            tone: _Tone.neutral,
            icon: Icons.hourglass_top_rounded,
            title: 'Starting session…',
            subtitle: 'Each ${perBlock(controller.blockSeconds.value)} is charged as it starts.',
          );
        case ChatSessionState.ended:
          return _Bar(
            tone: _Tone.neutral,
            icon: Icons.receipt_long_rounded,
            title: _endedTitle(controller.lastEndReason.value),
            subtitle: controller.minutesBilled.value > 0
                ? '${billedTime(controller.minutesBilled.value * controller.blockSeconds.value)} · '
                    '${controller.spentThisSession} coins${controller.earning.value ? ' earned' : ''}'
                : 'Nothing was charged.',
            actionLabel: 'Resume',
            onAction: onStart,
          );
        case ChatSessionState.none:
          return _Bar(
            tone: _Tone.brand,
            icon: Icons.play_circle_outline_rounded,
            title: 'Start chatting · ${controller.chatRatePerMinute}/${perBlock(controller.blockSeconds.value)}',
            subtitle:
                'Reading is free. You\'re only billed while a session runs.',
            actionLabel: 'Start',
            onAction: onStart,
          );
      }
    });
  }

  String _endedTitle(ChatEndReason? reason) {
    switch (reason) {
      case ChatEndReason.idleTimeout:
        return 'Session ended after a quiet stretch';
      case ChatEndReason.insufficientBalance:
        return 'Session ended — out of coins';
      case ChatEndReason.serverRestart:
        return 'Session ended';
      case ChatEndReason.endedByParticipant:
      case ChatEndReason.unknown:
      case null:
        return 'Session ended';
    }
  }
}

/// The live meter. `minutesBilled` counts blocks, each charged as it starts,
/// so the figure already covers the block in progress. The creator's copy
/// shows only what they've earned.
class _LiveBar extends StatelessWidget {
  const _LiveBar({required this.controller, required this.onEnd});

  final ChatThreadController controller;
  final VoidCallback onEnd;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: AppColors.rose.withOpacity(0.08),
      padding: const EdgeInsets.fromLTRB(16, 10, 10, 10),
      child: Column(
        children: [
          Row(
            children: [
              Container(
                height: 8,
                width: 8,
                decoration: const BoxDecoration(
                    color: AppColors.success, shape: BoxShape.circle),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Obx(
                  () => Text(
                    controller.earning.value
                        ? '${billedTime(controller.minutesBilled.value * controller.blockSeconds.value)} · '
                            'earned ${controller.spentThisSession} coins'
                        : '${billedTime(controller.minutesBilled.value * controller.blockSeconds.value)} billed · '
                            '${controller.spentThisSession} coins',
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700, fontSize: 13.5),
                  ),
                ),
              ),
              Obx(() {
                final balance = controller.payerBalance.value;
                if (balance == null) return const SizedBox.shrink();
                return Padding(
                  padding: const EdgeInsets.only(right: 6),
                  child: Text('$balance left', style: AppTextStyles.caption),
                );
              }),
              TextButton(
                onPressed: onEnd,
                style: TextButton.styleFrom(
                  foregroundColor: AppColors.error,
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  minimumSize: Size.zero,
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                child: const Text('End',
                    style: TextStyle(fontWeight: FontWeight.w800)),
              ),
            ],
          ),
          Obx(() {
            if (!controller.idleWarning.value) return const SizedBox.shrink();
            return Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Row(
                children: [
                  const Icon(Icons.timer_outlined,
                      size: 14, color: AppColors.coral),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      'Still there? The session ends shortly if nobody types.',
                      style: AppTextStyles.caption
                          .copyWith(color: AppColors.coral),
                    ),
                  ),
                ],
              ),
            );
          }),
        ],
      ),
    );
  }
}

enum _Tone { neutral, brand, warning }

class _Bar extends StatelessWidget {
  const _Bar({
    required this.tone,
    required this.icon,
    required this.title,
    required this.subtitle,
    this.actionLabel,
    this.onAction,
  });

  final _Tone tone;
  final IconData icon;
  final String title;
  final String subtitle;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final color = switch (tone) {
      _Tone.brand => AppColors.rose,
      _Tone.warning => AppColors.error,
      _Tone.neutral => AppColors.textSecondary,
    };

    return Container(
      color: color.withOpacity(0.08),
      padding: const EdgeInsets.fromLTRB(16, 10, 10, 10),
      child: Row(
        children: [
          Icon(icon, size: 18, color: color),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w700, fontSize: 13.5)),
                const SizedBox(height: 2),
                Text(subtitle, style: AppTextStyles.caption),
              ],
            ),
          ),
          if (actionLabel != null && onAction != null)
            TextButton(
              onPressed: onAction,
              style: TextButton.styleFrom(
                foregroundColor: color,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                minimumSize: Size.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              child: Text(actionLabel!,
                  style: const TextStyle(fontWeight: FontWeight.w800)),
            ),
        ],
      ),
    );
  }
}
