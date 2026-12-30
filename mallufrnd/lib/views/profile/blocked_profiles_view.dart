import 'package:flutter/material.dart';
import 'package:get/get.dart';
import 'package:intl/intl.dart';

import '../../controllers/blocked_profiles_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text_styles.dart';
import '../../core/widgets/app_snackbar.dart';
import '../../core/widgets/state_views.dart';
import '../../data/repositories/creator_repository.dart';

/// "Blocked profiles" — everyone the user has blocked, each with an unblock
/// button. Unblocking lets both sides see, call and message each other again.
class BlockedProfilesView extends StatefulWidget {
  const BlockedProfilesView({super.key});

  @override
  State<BlockedProfilesView> createState() => _BlockedProfilesViewState();
}

class _BlockedProfilesViewState extends State<BlockedProfilesView> {
  final BlockedProfilesController _controller = Get.put(
    BlockedProfilesController(repository: Get.find<CreatorRepository>()),
  );
  final ScrollController _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 200) {
        _controller.loadMore();
      }
    });
  }

  @override
  void dispose() {
    _scroll.dispose();
    Get.delete<BlockedProfilesController>();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.background,
        elevation: 0,
        foregroundColor: AppColors.textPrimary,
        title: const Text('Blocked profiles',
            style: TextStyle(fontWeight: FontWeight.w800)),
      ),
      body: RefreshIndicator(
        color: AppColors.rose,
        onRefresh: _controller.load,
        child: Obx(() {
          if (_controller.loading.value && _controller.blocks.isEmpty) {
            return const LoadingState(height: 400);
          }
          return ListView(
            controller: _scroll,
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
            physics: const AlwaysScrollableScrollPhysics(),
            children: [
              Text(
                'Blocked profiles can\'t see you, call you or message you. '
                'They aren\'t told that you blocked them.',
                style: AppTextStyles.caption,
              ),
              const SizedBox(height: 12),
              if (_controller.error.value != null &&
                  _controller.blocks.isEmpty)
                ErrorStateView(
                  message: _controller.error.value!,
                  onRetry: _controller.load,
                )
              else if (_controller.blocks.isEmpty)
                const EmptyState(
                  icon: Icons.block_rounded,
                  title: 'No blocked profiles',
                  message: 'Anyone you block will show up here.',
                )
              else
                ..._controller.blocks.map(
                  (block) => _BlockedRow(
                    block: block,
                    busy: _controller.unblocking.contains(block['id']),
                    onUnblock: () => _unblock(block),
                  ),
                ),
              if (_controller.loadingMore.value)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 16),
                  child: Center(
                    child: CircularProgressIndicator(color: AppColors.rose),
                  ),
                ),
            ],
          );
        }),
      ),
    );
  }

  Future<void> _unblock(Map<String, dynamic> block) async {
    final name = _BlockedRow.nameOf(block);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        title: Text('Unblock $name?'),
        content: const Text(
            'You\'ll be able to see, call and message each other again.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Unblock',
                style: TextStyle(color: AppColors.rose)),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    final error = await _controller.unblock(block['id'] as String);
    if (!mounted) return;
    if (error != null) {
      AppSnackbar.error(context, error);
    } else {
      AppSnackbar.success(context, '$name unblocked');
    }
  }
}

class _BlockedRow extends StatelessWidget {
  const _BlockedRow({
    required this.block,
    required this.busy,
    required this.onUnblock,
  });

  final Map<String, dynamic> block;
  final bool busy;
  final VoidCallback onUnblock;

  static String nameOf(Map<String, dynamic> block) {
    final user = block['user'];
    if (user is Map) {
      final name = (user['displayName'] ?? user['name']) as String?;
      if (name != null && name.trim().isNotEmpty) return name.trim();
    }
    return 'Deleted account';
  }

  @override
  Widget build(BuildContext context) {
    final name = nameOf(block);
    final createdAt = DateTime.tryParse(block['createdAt']?.toString() ?? '');
    final since = createdAt == null
        ? null
        : 'Blocked ${DateFormat('d MMM yyyy').format(createdAt.toLocal())}';

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        children: [
          Container(
            height: 46,
            width: 46,
            decoration: BoxDecoration(
              gradient: AppColors.brandGradient,
              borderRadius: BorderRadius.circular(14),
            ),
            alignment: Alignment.center,
            child: Text(
              name.characters.first.toUpperCase(),
              style: const TextStyle(
                  color: Colors.white, fontWeight: FontWeight.w800),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTextStyles.body
                        .copyWith(fontWeight: FontWeight.w800)),
                if (since != null) ...[
                  const SizedBox(height: 3),
                  Text(since, style: AppTextStyles.caption),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          TextButton(
            onPressed: busy ? null : onUnblock,
            style: TextButton.styleFrom(
              backgroundColor: AppColors.rose.withOpacity(0.1),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14)),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
            ),
            child: busy
                ? const SizedBox(
                    height: 16,
                    width: 16,
                    child: CircularProgressIndicator(
                        strokeWidth: 2, color: AppColors.rose),
                  )
                : const Text('Unblock',
                    style: TextStyle(
                        color: AppColors.rose, fontWeight: FontWeight.w700)),
          ),
        ],
      ),
    );
  }
}
