import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:get/get.dart';

import '../../controllers/call_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../wallet/topup_view.dart';
import 'widgets/call_avatar.dart';
import 'widgets/call_controls.dart';
import 'widgets/call_billing_chip.dart';
import '../../core/utils/billing_units.dart';

/// One screen for the whole call. It reacts to [CallController.phase] and shows
/// the right UI: outgoing ring, incoming ring, connecting, ongoing, or ended.
class CallView extends StatelessWidget {
  const CallView({super.key});

  @override
  Widget build(BuildContext context) {
    final c = Get.find<CallController>();

    return PopScope(
      // Don't let a back-gesture silently abandon an active call.
      canPop: false,
      onPopInvoked: (didPop) {
        if (didPop) return;
        final phase = c.phase.value;
        if (phase == CallPhase.ended || phase == CallPhase.idle) {
          c.dismiss();
        } else {
          c.hangUp();
        }
      },
      child: Scaffold(
        backgroundColor: const Color(0xFF17121A),
        // Force the body to fill the whole viewport so no phase layout can
        // collapse to half height (leaving the scaffold's dark half showing).
        body: SizedBox.expand(
          child: Obx(() {
            switch (c.phase.value) {
              case CallPhase.ongoing:
                return _OngoingBody(c: c);
              case CallPhase.incoming:
                return _RingingBody(c: c, incoming: true);
              case CallPhase.outgoing:
              case CallPhase.connecting:
                return _RingingBody(c: c, incoming: false);
              case CallPhase.ended:
              case CallPhase.idle:
                return _EndedBody(c: c);
            }
          }),
        ),
      ),
    );
  }
}

/// Outgoing / incoming / connecting all share this centered avatar layout.
class _RingingBody extends StatelessWidget {
  const _RingingBody({required this.c, required this.incoming});
  final CallController c;
  final bool incoming;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      height: double.infinity,
      decoration: const BoxDecoration(gradient: AppColors.auroraGradient),
      child: SafeArea(
        child: Column(
          children: [
            const Spacer(flex: 2),
            Text(
              c.isVideo ? 'Video call' : 'Audio call',
              style: TextStyle(
                color: Colors.white.withOpacity(0.85),
                fontWeight: FontWeight.w600,
                letterSpacing: 1,
              ),
            ),
            const SizedBox(height: 28),
            CallAvatar(name: c.peerName.value, size: 128, pulse: true),
            const SizedBox(height: 24),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 32),
              child: Text(
                c.peerName.value,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: AppTextStyles.wordmark.copyWith(fontSize: 30),
              ),
            ),
            const SizedBox(height: 10),
            Text(
              _statusLine(),
              style: TextStyle(
                color: Colors.white.withOpacity(0.85),
                fontSize: 15,
                fontWeight: FontWeight.w500,
              ),
            ),
            if (c.isCaller.value && c.ratePerMinute.value > 0) ...[
              const SizedBox(height: 8),
              Text(
                '${c.ratePerMinute.value} coins / ${perBlock(c.blockSeconds.value)}',
                style: TextStyle(
                    color: Colors.white.withOpacity(0.7), fontSize: 13),
              ),
              // The balance is seeded from the wallet at call start, so the
              // caller can see what they are spending against before the first
              // billing tick a minute into the call.
              Obx(() {
                final balance = c.callerBalance.value;
                if (balance == null) return const SizedBox.shrink();
                return Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    '$balance coins in your wallet',
                    style: TextStyle(
                        color: Colors.white.withOpacity(0.7), fontSize: 12.5),
                  ),
                );
              }),
            ],
            const Spacer(flex: 3),
            _RingingActions(c: c, incoming: incoming),
            const SizedBox(height: 40),
          ],
        ),
      ),
    );
  }

  String _statusLine() {
    switch (c.phase.value) {
      case CallPhase.incoming:
        return 'is calling you…';
      case CallPhase.connecting:
        return 'Connecting…';
      case CallPhase.outgoing:
      default:
        return 'Calling…';
    }
  }
}

class _RingingActions extends StatelessWidget {
  const _RingingActions({required this.c, required this.incoming});
  final CallController c;
  final bool incoming;

  @override
  Widget build(BuildContext context) {
    if (incoming) {
      return Row(
        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
        children: [
          CallCircleButton(
            icon: Icons.call_end_rounded,
            color: AppColors.error,
            label: 'Decline',
            onTap: c.declineCall,
          ),
          CallCircleButton(
            icon: c.isVideo ? Icons.videocam_rounded : Icons.call_rounded,
            color: AppColors.success,
            label: 'Accept',
            onTap: c.acceptCall,
          ),
        ],
      );
    }
    return CallCircleButton(
      icon: Icons.call_end_rounded,
      color: AppColors.error,
      label: 'Cancel',
      onTap: c.hangUp,
    );
  }
}

/// Active call: full-bleed remote video (or audio avatar), self-view PiP,
/// live billing chip, and the media controls.
class _OngoingBody extends StatelessWidget {
  const _OngoingBody({required this.c});
  final CallController c;

  @override
  Widget build(BuildContext context) {
    final rtc = c.rtc;
    return Stack(
      fit: StackFit.expand,
      children: [
        // Remote media / audio placeholder.
        Positioned.fill(
          child: Obx(() {
            if (c.isVideo && c.remoteConnected.value && rtc != null) {
              return RTCVideoView(
                rtc.remoteRenderer,
                objectFit: RTCVideoViewObjectFit.RTCVideoViewObjectFitCover,
              );
            }
            return Container(
              decoration:
                  const BoxDecoration(gradient: AppColors.auroraGradient),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  CallAvatar(name: c.peerName.value, size: 128, pulse: false),
                  const SizedBox(height: 20),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 32),
                    child: Text(
                      c.peerName.value,
                      textAlign: TextAlign.center,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTextStyles.wordmark.copyWith(fontSize: 26),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    c.remoteConnected.value ? 'Connected' : 'Connecting…',
                    style: TextStyle(color: Colors.white.withOpacity(0.85)),
                  ),
                ],
              ),
            );
          }),
        ),

        // Top bar: name + live billing chip on the left (width-constrained so
        // they never overflow), self-view PiP on the right for video calls.
        Positioned(
          top: MediaQuery.of(context).padding.top + 12,
          left: 16,
          right: 16,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      c.peerName.value,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTextStyles.wordmark.copyWith(fontSize: 20),
                    ),
                    const SizedBox(height: 8),
                    // Scale the chip down rather than overflow on narrow phones.
                    Align(
                      alignment: Alignment.centerLeft,
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: CallBillingChip(c: c),
                      ),
                    ),
                  ],
                ),
              ),
              if (c.isVideo && rtc != null) ...[
                const SizedBox(width: 12),
                Obx(
                  () => Container(
                    height: 168,
                    width: 116,
                    clipBehavior: Clip.antiAlias,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: Colors.white24),
                    ),
                    child: c.camEnabled.value
                        ? RTCVideoView(rtc.localRenderer, mirror: true)
                        : Container(
                            color: Colors.black38,
                            child: const Icon(Icons.videocam_off_rounded,
                                color: Colors.white54),
                          ),
                  ),
                ),
              ],
            ],
          ),
        ),

        // Bottom controls.
        Align(
          alignment: Alignment.bottomCenter,
          child: CallControls(c: c),
        ),
      ],
    );
  }
}

class _EndedBody extends StatelessWidget {
  const _EndedBody({required this.c});
  final CallController c;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Column(
        children: [
          const Spacer(flex: 2),
          CallAvatar(name: c.peerName.value, size: 108, pulse: false),
          const SizedBox(height: 24),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 32),
            child: Text(
              c.peerName.value,
              textAlign: TextAlign.center,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: AppTextStyles.wordmark.copyWith(fontSize: 26),
            ),
          ),
          const SizedBox(height: 12),
          Text(
            c.endMessage ?? 'Call ended',
            textAlign: TextAlign.center,
            style: TextStyle(
                color: Colors.white.withOpacity(0.85),
                fontSize: 16,
                fontWeight: FontWeight.w500),
          ),
          if (c.minutesBilled.value > 0) ...[
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              decoration: BoxDecoration(
                color: Colors.white.withOpacity(0.08),
                borderRadius: BorderRadius.circular(14),
              ),
              child: Text(
                // Every started block was charged, so this is the whole receipt.
                c.isCaller.value
                    ? 'Billed ${billedTime(c.minutesBilled.value * c.blockSeconds.value)} · ${c.costSoFar} coins'
                    : 'Earned ${c.costSoFar} coins · ${billedTime(c.minutesBilled.value * c.blockSeconds.value)}',
                style: const TextStyle(
                    color: Colors.white, fontWeight: FontWeight.w600),
              ),
            ),
          ] else if (c.endReason.value == CallEndReason.endedByParticipant &&
              c.elapsedSeconds.value > 0 &&
              c.isPaidCall) ...[
            const SizedBox(height: 16),
            Text(
              'Under a minute — nothing was charged.',
              style: TextStyle(color: Colors.white.withOpacity(0.7)),
            ),
          ],
          const Spacer(flex: 3),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 40),
            child: Column(
              children: [
                // A refusal the user can act on gets the action that fixes it —
                // and only that one. The server's ordering guarantees at most
                // one applies, so we never offer coins to someone who needs a
                // subscription (or who has been blocked).
                if (c.needsTopUp.value)
                  _EndAction(
                    label: 'Add coins',
                    onTap: () {
                      c.dismiss();
                      Get.to(() => const TopupView());
                    },
                  )
                else if (c.needsSubscription.value)
                  _EndAction(
                    label: 'Subscribe',
                    onTap: c.dismiss,
                  ),
                if (c.needsTopUp.value || c.needsSubscription.value)
                  const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: TextButton(
                    onPressed: c.dismiss,
                    style: TextButton.styleFrom(
                      backgroundColor:
                          c.needsTopUp.value || c.needsSubscription.value
                              ? Colors.white24
                              : Colors.white,
                      foregroundColor:
                          c.needsTopUp.value || c.needsSubscription.value
                              ? Colors.white
                              : AppColors.textPrimary,
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(16)),
                    ),
                    child: const Text('Done',
                        style: TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16)),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 40),
        ],
      ),
    );
  }
}

/// The one action that fixes a refused call, when there is one.
class _EndAction extends StatelessWidget {
  const _EndAction({required this.label, required this.onTap});

  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => SizedBox(
        width: double.infinity,
        child: ElevatedButton(
          onPressed: onTap,
          style: ElevatedButton.styleFrom(
            backgroundColor: Colors.white,
            foregroundColor: AppColors.textPrimary,
            padding: const EdgeInsets.symmetric(vertical: 16),
            shape:
                RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          ),
          child: Text(label,
              style:
                  const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
        ),
      );
}
