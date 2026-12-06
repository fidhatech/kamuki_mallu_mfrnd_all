import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../controllers/call_controller.dart';
import '../../../core/widgets/coin.dart';
import '../../../core/utils/billing_units.dart';

/// Live in-call status.
///
/// **Billed** (or **earned**, for the creator) is what the server has actually
/// moved: each block is charged as it starts, so it already covers the block in
/// progress and steps up on every `call:billing-tick`. Below it, a countdown to
/// the next charge. The creator's copy shows only their earnings — never the
/// caller's price or balance, which the server doesn't send them.
///
/// The client never runs its own billing timer. Everything authoritative here
/// arrives on the socket.
class CallBillingChip extends StatelessWidget {
  const CallBillingChip({super.key, required this.c});

  final CallController c;

  String _clock(int s) {
    final m = (s ~/ 60).toString().padLeft(2, '0');
    final sec = (s % 60).toString().padLeft(2, '0');
    return '$m:$sec';
  }

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      final elapsed = _clock(c.elapsedSeconds.value);
      final paid = c.isPaidCall || c.minutesBilled.value > 0;

      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: Colors.black.withOpacity(0.35),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const _Dot(),
                const SizedBox(width: 8),
                Text(
                  elapsed,
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w700,
                    fontFeatures: [ui.FontFeature.tabularFigures()],
                  ),
                ),
                if (paid) ...[
                  _sep(),
                  if (c.isCaller.value)
                    // Seeded from the wallet at call start and overwritten by
                    // every billing tick, so it is a real number from the
                    // first second rather than a dash until the first minute
                    // completes.
                    _metric(
                      Icons.account_balance_wallet_rounded,
                      c.callerBalance.value?.toString() ?? '—',
                      'left',
                    )
                  else
                    _metric(Icons.timer_outlined,
                        billedTime(c.minutesBilled.value * c.blockSeconds.value), ''),
                  _sep(),
                  _metric(
                    c.isCaller.value
                        ? Icons.payments_rounded
                        : Icons.savings_rounded,
                    '${c.costSoFar}',
                    c.isCaller.value ? 'billed' : 'earned',
                  ),
                  _sep(),
                  _metric(
                    Icons.speed_rounded,
                    '${c.ratePerMinute.value}',
                    '/${perBlock(c.blockSeconds.value)}',
                  ),
                ],
              ],
            ),
          ),
          if (paid) ...[
            const SizedBox(height: 6),
            _RunningLine(c: c),
          ],
        ],
      );
    });
  }

  Widget _sep() => Container(
        margin: const EdgeInsets.symmetric(horizontal: 10),
        height: 14,
        width: 1,
        color: Colors.white24,
      );

  Widget _metric(IconData icon, String value, String unit) => Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Anything counted in coins shows the coin.
          [Icons.account_balance_wallet_rounded, Icons.payments_rounded, Icons.savings_rounded].contains(icon)
              ? const Coin(size: 14)
              : Icon(icon, size: 14, color: Colors.white70),
          const SizedBox(width: 5),
          Text(value,
              style: const TextStyle(
                  color: Colors.white, fontWeight: FontWeight.w700)),
          const SizedBox(width: 3),
          Text(unit,
              style: const TextStyle(color: Colors.white60, fontSize: 11)),
        ],
      );
}

/// How long until the next block is charged — or, for a caller about to run
/// dry, the warning that the call will end.
class _RunningLine extends StatelessWidget {
  const _RunningLine({required this.c});
  final CallController c;

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      final low = c.lowBalance;

      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: low
              ? const Color(0xFFE23D5C).withOpacity(0.85)
              : Colors.black.withOpacity(0.28),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              low ? Icons.warning_amber_rounded : Icons.trending_up_rounded,
              size: 13,
              color: Colors.white70,
            ),
            const SizedBox(width: 6),
            Text(
              low
                  ? 'Low balance — call ends when coins run out'
                  : c.isCaller.value
                      ? 'Next charge in ${billedTime(c.secondsToNextCharge)}'
                      : 'Next earning in ${billedTime(c.secondsToNextCharge)}',
              style: const TextStyle(
                color: Colors.white,
                fontSize: 11,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      );
    });
  }
}

class _Dot extends StatelessWidget {
  const _Dot();

  @override
  Widget build(BuildContext context) => Container(
        height: 8,
        width: 8,
        decoration: const BoxDecoration(
            color: Color(0xFF34C759), shape: BoxShape.circle),
      );
}
