import 'package:flutter/material.dart';

import '../../../core/theme/app_text_styles.dart';

/// Circular initials avatar used on the call screens, with an optional pulse
/// ring while ringing/connecting.
class CallAvatar extends StatefulWidget {
  const CallAvatar({
    super.key,
    required this.name,
    this.size = 120,
    this.pulse = false,
  });

  final String name;
  final double size;
  final bool pulse;

  @override
  State<CallAvatar> createState() => _CallAvatarState();
}

class _CallAvatarState extends State<CallAvatar>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1400),
  );

  @override
  void initState() {
    super.initState();
    if (widget.pulse) _controller.repeat();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  String get _initials {
    final parts =
        widget.name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final avatar = Container(
      height: widget.size,
      width: widget.size,
      decoration: BoxDecoration(
        color: Colors.white.withOpacity(0.22),
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white, width: 2),
      ),
      alignment: Alignment.center,
      child: Text(
        _initials,
        style: AppTextStyles.wordmark.copyWith(fontSize: widget.size * 0.34),
      ),
    );

    if (!widget.pulse) return avatar;

    return AnimatedBuilder(
      animation: _controller,
      builder: (context, child) {
        final t = _controller.value;
        return SizedBox(
          height: widget.size * 1.6,
          width: widget.size * 1.6,
          child: Stack(
            alignment: Alignment.center,
            children: [
              _ring(t),
              _ring((t + 0.5) % 1.0),
              child!,
            ],
          ),
        );
      },
      child: avatar,
    );
  }

  Widget _ring(double t) {
    return Container(
      height: widget.size * (1 + t * 0.6),
      width: widget.size * (1 + t * 0.6),
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white.withOpacity((1 - t) * 0.5)),
      ),
    );
  }
}
