import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../controllers/call_controller.dart';

/// Live in-call status.
///
/// There are two numbers here and the difference between them is the whole
/// point. **Billed** is what the server has actually taken: it moves in whole
/// steps on each `call:billing-tick`, because only completed minutes are
/// charged and the trailing partial minute is free — a call that ends at 2:34
/// bills exactly two minutes. **Running** is the per-second projection of the
/// minute in progress, which is the number people expect to watch tick, and it
/// is labelled as an estimate so nobody reads it as a charge.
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
                    _metric(
                        Icons.timer_outlined, '${c.minutesBilled.value}', 'min'),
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
                    '/min',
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
          Icon(icon, size: 14, color: Colors.white70),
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

/// The ticking estimate, plus how long until the next charge lands. It exists
/// because a figure that only moves once a minute looks frozen — but it is
/// explicitly an estimate, since the minute in progress is not charged if the
/// call ends first.
class _RunningLine extends StatelessWidget {
  const _RunningLine({required this.c});
  final CallController c;

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      final projected = c.projectedSpend;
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
                  ? (c.isCaller.value
                      ? 'Low balance — call ends when credits run out'
                      : 'Caller is running low')
                  : '≈ ${projected.toStringAsFixed(1)} · next charge in '
                      '${c.secondsToNextCharge}s',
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
