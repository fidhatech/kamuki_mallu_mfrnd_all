import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../../controllers/call_controller.dart';
import '../../../core/theme/app_colors.dart';

/// Bottom control bar for an ongoing call: mute, camera toggle, switch camera
/// (video only), and hang up.
class CallControls extends StatelessWidget {
  const CallControls({super.key, required this.c});
  final CallController c;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(
          bottom: MediaQuery.of(context).padding.bottom + 28, top: 20),
      child: Obx(
        () => Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            _Btn(
              icon: c.micEnabled.value
                  ? Icons.mic_rounded
                  : Icons.mic_off_rounded,
              active: !c.micEnabled.value,
              onTap: c.toggleMic,
            ),
            if (c.isVideo) ...[
              const SizedBox(width: 18),
              _Btn(
                icon: c.camEnabled.value
                    ? Icons.videocam_rounded
                    : Icons.videocam_off_rounded,
                active: !c.camEnabled.value,
                onTap: c.toggleCamera,
              ),
              const SizedBox(width: 18),
              _Btn(
                icon: Icons.cameraswitch_rounded,
                active: false,
                onTap: c.switchCamera,
              ),
            ],
            const SizedBox(width: 18),
            _Btn(
              icon: Icons.call_end_rounded,
              active: true,
              activeColor: AppColors.error,
              large: true,
              onTap: c.hangUp,
            ),
          ],
        ),
      ),
    );
  }
}

/// A large labelled circular action button used on the ringing screens
/// (accept / decline / cancel).
class CallCircleButton extends StatelessWidget {
  const CallCircleButton({
    super.key,
    required this.icon,
    required this.color,
    required this.label,
    required this.onTap,
  });

  final IconData icon;
  final Color color;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        GestureDetector(
          onTap: onTap,
          child: Container(
            height: 72,
            width: 72,
            decoration: BoxDecoration(
              color: color,
              shape: BoxShape.circle,
              boxShadow: [
                BoxShadow(
                  color: color.withOpacity(0.4),
                  blurRadius: 18,
                  offset: const Offset(0, 8),
                ),
              ],
            ),
            child: Icon(icon, color: Colors.white, size: 32),
          ),
        ),
        const SizedBox(height: 10),
        Text(label,
            style: TextStyle(
                color: Colors.white.withOpacity(0.9),
                fontWeight: FontWeight.w600)),
      ],
    );
  }
}

class _Btn extends StatelessWidget {
  const _Btn({
    required this.icon,
    required this.onTap,
    this.active = false,
    this.activeColor = Colors.white,
    this.large = false,
  });

  final IconData icon;
  final VoidCallback onTap;
  final bool active;
  final Color activeColor;
  final bool large;

  @override
  Widget build(BuildContext context) {
    final size = large ? 68.0 : 56.0;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        height: size,
        width: size,
        decoration: BoxDecoration(
          color: active ? activeColor : Colors.white.withOpacity(0.16),
          shape: BoxShape.circle,
        ),
        child: Icon(
          icon,
          color: active && activeColor != Colors.white
              ? Colors.white
              : (active ? AppColors.textPrimary : Colors.white),
          size: large ? 30 : 24,
        ),
      ),
    );
  }
}
