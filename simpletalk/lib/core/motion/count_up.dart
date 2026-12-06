import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

/// A number that counts up to its value, and glides to each new value after —
/// the app's port of Magic UI's number ticker. Indian digit grouping, same as
/// the admin console. Shows the value straight away under the system "remove
/// animations" setting.
class CountUp extends StatefulWidget {
  const CountUp({super.key, required this.value, this.style, this.duration = const Duration(milliseconds: 1100)});

  final int value;
  final TextStyle? style;
  final Duration duration;

  @override
  State<CountUp> createState() => _CountUpState();
}

class _CountUpState extends State<CountUp> {
  static final _fmt = NumberFormat.decimalPattern('en_IN');
  double _from = 0;

  @override
  void didUpdateWidget(covariant CountUp oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.value != widget.value) _from = oldWidget.value.toDouble();
  }

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.of(context).disableAnimations;
    return TweenAnimationBuilder<double>(
      key: ValueKey(widget.value),
      tween: Tween(begin: still ? widget.value.toDouble() : _from, end: widget.value.toDouble()),
      duration: still ? Duration.zero : widget.duration,
      curve: const Cubic(0.16, 1, 0.3, 1),
      builder: (context, v, _) => Text(_fmt.format(v.round()), style: widget.style),
    );
  }
}
