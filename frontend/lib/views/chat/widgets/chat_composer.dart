import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';

/// The message input.
///
/// It is disabled for exactly one reason at a time and always says which —
/// "not available", "subscribe", "start a session". A composer that is greyed
/// out with no explanation is the most confusing thing a chat screen can do,
/// and on a paid creator with no live session it is also the *correct* state:
/// sending into a paid thread with no session answers `session_inactive`.
class ChatComposer extends StatefulWidget {
  const ChatComposer({
    super.key,
    required this.enabled,
    required this.onSend,
    required this.onTyping,
    required this.onAttach,
    this.disabledReason,
    this.uploading = false,
    this.uploadProgress = 0,
  });

  final bool enabled;
  final ValueChanged<String> onSend;
  final VoidCallback onTyping;
  final VoidCallback onAttach;
  final String? disabledReason;
  final bool uploading;
  final double uploadProgress;

  @override
  State<ChatComposer> createState() => _ChatComposerState();
}

class _ChatComposerState extends State<ChatComposer> {
  final TextEditingController _text = TextEditingController();
  final FocusNode _focus = FocusNode();
  bool _hasText = false;

  @override
  void initState() {
    super.initState();
    _text.addListener(() {
      final has = _text.text.trim().isNotEmpty;
      if (has != _hasText) setState(() => _hasText = has);
      if (has) widget.onTyping();
    });
  }

  @override
  void dispose() {
    _text.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _send() {
    final body = _text.text.trim();
    if (body.isEmpty) return;
    widget.onSend(body);
    _text.clear();
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.only(
        left: 12,
        right: 12,
        top: 10,
        bottom: MediaQuery.of(context).padding.bottom + 10,
      ),
      decoration: BoxDecoration(
        color: AppColors.surface,
        boxShadow: [
          BoxShadow(
            color: Colors.black.withOpacity(0.05),
            blurRadius: 16,
            offset: const Offset(0, -4),
          ),
        ],
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (widget.uploading)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Row(
                children: [
                  Expanded(
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(4),
                      child: LinearProgressIndicator(
                        value: widget.uploadProgress,
                        minHeight: 5,
                        backgroundColor: AppColors.field,
                        color: AppColors.rose,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Text('${(widget.uploadProgress * 100).round()}%',
                      style: AppTextStyles.caption),
                ],
              ),
            ),
          if (!widget.enabled && widget.disabledReason != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(
                children: [
                  const Icon(Icons.lock_outline_rounded,
                      size: 14, color: AppColors.textSecondary),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(widget.disabledReason!,
                        style: AppTextStyles.caption),
                  ),
                ],
              ),
            ),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              IconButton(
                onPressed: widget.enabled && !widget.uploading
                    ? widget.onAttach
                    : null,
                icon: const Icon(Icons.add_photo_alternate_outlined),
                color: AppColors.textSecondary,
              ),
              Expanded(
                child: Container(
                  constraints: const BoxConstraints(maxHeight: 120),
                  decoration: BoxDecoration(
                    color: AppColors.field,
                    borderRadius: BorderRadius.circular(22),
                  ),
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: TextField(
                    controller: _text,
                    focusNode: _focus,
                    enabled: widget.enabled,
                    minLines: 1,
                    maxLines: 5,
                    textCapitalization: TextCapitalization.sentences,
                    onSubmitted: (_) => _send(),
                    decoration: InputDecoration(
                      border: InputBorder.none,
                      hintText: widget.enabled
                          ? 'Message…'
                          : (widget.disabledReason ?? 'Unavailable'),
                      hintStyle: AppTextStyles.subheading,
                      contentPadding:
                          const EdgeInsets.symmetric(vertical: 12),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              GestureDetector(
                onTap: widget.enabled && _hasText ? _send : null,
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  height: 44,
                  width: 44,
                  decoration: BoxDecoration(
                    gradient: widget.enabled && _hasText
                        ? AppColors.brandGradient
                        : null,
                    color: widget.enabled && _hasText
                        ? null
                        : AppColors.field,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    Icons.send_rounded,
                    size: 20,
                    color: widget.enabled && _hasText
                        ? Colors.white
                        : AppColors.textSecondary,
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
