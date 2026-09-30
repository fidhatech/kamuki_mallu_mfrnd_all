import 'dart:io';

import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:image_picker/image_picker.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/chat_inbox_controller.dart';
import '../../controllers/chat_thread_controller.dart';
import '../../controllers/wallet_controller.dart';
import '../../core/media/mime_types.dart';
import '../../core/media/upload_service.dart';
import '../../core/network/socket_service.dart';
import '../../core/notifications/push_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/state_views.dart';
import '../../data/models/media_model.dart';
import '../../data/repositories/chat_repository.dart';
import '../creator/creator_profile_view.dart';
import '../wallet/topup_view.dart';
import 'widgets/chat_composer.dart';
import 'widgets/chat_session_bar.dart';
import 'widgets/message_bubble.dart';
import '../../core/utils/billing_units.dart';

/// One conversation.
///
/// The screen is built around a rule that is easy to get backwards: **opening
/// a thread costs nothing.** History loads, the transcript scrolls, old
/// attachments render — none of it bills. A session is a separate, deliberate
/// act, because a session that starts on screen-open charges someone for
/// reading messages they already paid for.
class ChatThreadView extends StatefulWidget {
  const ChatThreadView({
    super.key,
    required this.threadId,
    required this.peerId,
    required this.peerName,
    required this.chatRatePerMinute,
    this.chatBlockSeconds = 60,
  });

  final String threadId;
  final String peerId;
  final String peerName;
  final int chatRatePerMinute;

  /// Seconds [chatRatePerMinute] buys (admin-set; a minute by default).
  final int chatBlockSeconds;

  @override
  State<ChatThreadView> createState() => _ChatThreadViewState();
}

class _ChatThreadViewState extends State<ChatThreadView> {
  late final ChatThreadController _controller;
  final ScrollController _scroll = ScrollController();
  final UploadService _uploads = Get.find<UploadService>();

  bool _uploading = false;
  double _uploadProgress = 0;

  @override
  void initState() {
    super.initState();
    _controller = Get.put(
      ChatThreadController(
        repository: Get.find<ChatRepository>(),
        socket: Get.find<SocketService>(),
        wallet: Get.find<WalletController>(),
        inbox: Get.find<ChatInboxController>(),
        threadId: widget.threadId,
        peerId: widget.peerId,
        peerName: widget.peerName,
        myUserId: Get.find<AuthController>().user.value?.id ?? '',
        chatRatePerMinute: widget.chatRatePerMinute,
        chatBlockSeconds: widget.chatBlockSeconds,
      ),
      tag: widget.threadId,
    );
    // Its messages are on screen now: no notification for them, and any
    // already in the tray goes away.
    PushService.instance.threadOpened(widget.threadId);

    _scroll.addListener(() {
      // The transcript is descending on the wire, so "older" is up.
      if (_scroll.position.pixels <= 60) _controller.loadOlder();
    });

    // Keep the view pinned to the newest message as things arrive.
    _controller.messages.listen((_) => _scrollToBottom());

    ever<String?>(_controller.error, (message) {
      if (message != null && mounted) {
        AppSnackbar.error(context, message);
        _controller.error.value = null;
      }
    });
  }

  @override
  void dispose() {
    PushService.instance.threadClosed(widget.threadId);
    _scroll.dispose();
    Get.delete<ChatThreadController>(tag: widget.threadId);
    super.dispose();
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOut,
      );
    });
  }

  Future<void> _attach() async {
    final picker = ImagePicker();
    final choice = await showModalBottomSheet<XFile?>(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (ctx) => _AttachSheet(picker: picker),
    );
    if (choice == null) return;

    setState(() {
      _uploading = true;
      _uploadProgress = 0;
    });

    try {
      final file = File(choice.path);
      final mediaId = await _uploads.upload(
        file: file,
        kind: MediaKind.chatAttachment,
        onProgress: (p) => setState(() => _uploadProgress = p.fraction),
      );
      final isVideo = MimeTypes.isVideo(MimeTypes.forPath(choice.path));
      _controller.sendMedia(mediaId: mediaId, isVideo: isVideo);
    } catch (e) {
      if (mounted) {
        // The API's own message carries the real size/type limit — the app
        // never hardcodes one, so it shows whatever the server said.
        AppSnackbar.error(context, e.toString());
      }
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final myId = Get.find<AuthController>().user.value?.id ?? '';

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.surface,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        titleSpacing: 0,
        title: GestureDetector(
          onTap: () =>
              Get.to(() => CreatorProfileView(creatorId: widget.peerId)),
          child: Row(
            children: [
              Container(
                height: 38,
                width: 38,
                decoration: const BoxDecoration(
                    gradient: AppColors.brandGradient, shape: BoxShape.circle),
                alignment: Alignment.center,
                child: Text(
                  widget.peerName.isEmpty
                      ? '?'
                      : widget.peerName[0].toUpperCase(),
                  style: const TextStyle(
                      color: Colors.white, fontWeight: FontWeight.w800),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(widget.peerName,
                        style: AppTextStyles.body
                            .copyWith(fontWeight: FontWeight.w800)),
                    Obx(() => Text(
                          _controller.peerTyping.value
                              ? 'typing…'
                              : (widget.chatRatePerMinute <= 0
                                  ? 'Free chat'
                                  : '${widget.chatRatePerMinute} coins / ${perBlock(widget.chatBlockSeconds)}'),
                          style: AppTextStyles.caption,
                        )),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
      body: Column(
        children: [
          ChatSessionBar(
            controller: _controller,
            onStart: _controller.startSession,
            onEnd: _controller.endSession,
            onTopUp: () => Get.to(() => const TopupView()),
            onSubscribe: () =>
                Get.to(() => CreatorProfileView(creatorId: widget.peerId)),
          ),
          Expanded(
            child: Obx(() {
              if (_controller.loadingHistory.value &&
                  _controller.messages.isEmpty) {
                return const LoadingState();
              }
              if (_controller.messages.isEmpty) {
                return Padding(
                  padding: const EdgeInsets.all(24),
                  child: EmptyState(
                    icon: Icons.waving_hand_rounded,
                    title: 'Say hello',
                    message: widget.chatRatePerMinute <= 0
                        ? 'Messages here are free.'
                        : 'You\'re billed only while a session is running.',
                    compact: true,
                  ),
                );
              }
              return ListView.builder(
                controller: _scroll,
                padding: const EdgeInsets.symmetric(vertical: 12),
                itemCount: _controller.messages.length,
                itemBuilder: (_, i) {
                  final message = _controller.messages[i];
                  return MessageBubble(
                    message: message,
                    isMine: message.senderId == myId,
                    onRetry: _controller.retry,
                  );
                },
              );
            }),
          ),
          Obx(
            () => ChatComposer(
              enabled: _controller.canSend && !_uploading,
              uploading: _uploading,
              uploadProgress: _uploadProgress,
              disabledReason: _disabledReason(),
              onSend: _controller.sendText,
              onTyping: _controller.notifyTyping,
              onAttach: _attach,
            ),
          ),
        ],
      ),
    );
  }

  String? _disabledReason() {
    if (_controller.composerBlockedReason.value != null) {
      return _controller.composerBlockedReason.value;
    }
    if (_controller.canSend) return null;
    if (_controller.sessionState.value == ChatSessionState.starting) {
      return 'Starting your session…';
    }
    return 'Start a session to send a message.';
  }
}

class _AttachSheet extends StatelessWidget {
  const _AttachSheet({required this.picker});
  final ImagePicker picker;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.only(
        left: 20,
        right: 20,
        top: 16,
        bottom: MediaQuery.of(context).padding.bottom + 20,
      ),
      decoration: const BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text('Send a photo or video', style: AppTextStyles.label),
          const SizedBox(height: 6),
          Text(
            'Attachments are deleted after 24 hours.',
            style: AppTextStyles.caption,
          ),
          const SizedBox(height: 16),
          _Option(
            icon: Icons.photo_camera_rounded,
            label: 'Camera',
            onTap: () async => Navigator.of(context).pop(
              await picker.pickImage(
                  source: ImageSource.camera, imageQuality: 85),
            ),
          ),
          _Option(
            icon: Icons.photo_library_rounded,
            label: 'Photo library',
            onTap: () async => Navigator.of(context).pop(
              await picker.pickImage(
                  source: ImageSource.gallery, imageQuality: 85),
            ),
          ),
          _Option(
            icon: Icons.videocam_rounded,
            label: 'Video',
            onTap: () async => Navigator.of(context).pop(
              await picker.pickVideo(source: ImageSource.gallery),
            ),
          ),
        ],
      ),
    );
  }
}

class _Option extends StatelessWidget {
  const _Option({required this.icon, required this.label, required this.onTap});

  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => ListTile(
        onTap: onTap,
        leading: Container(
          height: 40,
          width: 40,
          decoration: BoxDecoration(
            color: AppColors.field,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Icon(icon, size: 20, color: AppColors.rose),
        ),
        title: Text(label,
            style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w700)),
        contentPadding: EdgeInsets.zero,
      );
}
