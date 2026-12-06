import 'package:flutter/material.dart';
import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/discovery_controller.dart';
import '../../controllers/home_shell_controller.dart';
import '../../controllers/my_content_controller.dart';
import '../../controllers/provider_console_controller.dart';
import '../../core/media/upload_service.dart';
import '../../core/notifications/push_service.dart';
import '../../core/theme/app_colors.dart';
import '../../data/repositories/content_repository.dart';
import '../chat/chat_inbox_view.dart';
import '../content/feed_view.dart';
import '../creator_console/console_view.dart';
import '../creator_console/earnings_view.dart';
import '../discovery/discovery_view.dart';
import '../wallet/wallet_view.dart';
import 'home_tab.dart';
import 'tabs/profile_tab.dart';
import 'tabs/social_tab.dart';
import 'widgets/app_bottom_nav.dart';
import 'widgets/welcome_gift_sheet.dart';

/// The authenticated container.
///
/// One binary serves both sides of the product, and the tabs differ because
/// the jobs do. A user browses, subscribes, chats and spends; a creator
/// manages availability and rates, publishes, and watches what they earn. The
/// split is on `role`, and it matters for more than layout: every
/// `/api/provider/*` route answers `403` to a plain user, so those screens
/// must never be constructed for one.
///
/// The selected tab lives in [HomeShellController] rather than in this
/// widget's state, so a screen nested inside a tab can move the user to
/// another tab — see the empty states in the inbox and the feed.
class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  late final HomeShellController _shell;
  late final bool _isCreator;

  @override
  void initState() {
    super.initState();
    final isCreator =
        Get.find<AuthController>().user.value?.isServiceProvider ?? false;
    _isCreator = isCreator;
    _shell = Get.put(HomeShellController(isCreator: isCreator));

    // Warm discovery for a user so the first tab is populated rather than
    // spinning; presence is re-read on focus anyway.
    if (!isCreator) Get.find<DiscoveryController>();

    // A creator's console is what tells the call layer the rate card, so it has
    // to exist before the first ring rather than when the Studio tab is first
    // painted — otherwise an incoming call shows no earnings until the first
    // billing tick a minute in.
    if (isCreator) Get.find<ProviderConsoleController>();

    // The Social tab is a tab body inside an IndexedStack, so it is built once
    // and never disposed while the session lasts — its controller belongs to
    // the shell for the same span. It is also what the composer writes into,
    // and the composer is pushed over the tab rather than owning anything.
    if (isCreator) {
      Get.put(
        MyContentController(
          content: Get.find<ContentRepository>(),
          uploads: Get.find<UploadService>(),
          console: Get.find<ProviderConsoleController>(),
        ),
      );
    }

    // A notification tapped while signed out or before the shell existed
    // (including the one that cold-started the app) opens once we're up.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      PushService.instance.consumePendingOpen();
      // A brand-new account's welcome bonus, celebrated once.
      if (mounted) WelcomeGift.maybeShow(context);
    });
  }

  @override
  void dispose() {
    // Scoped to the session: signing in again rebuilds the shell, and a
    // retained controller would carry the previous account's role.
    Get.delete<HomeShellController>();
    if (_isCreator) Get.delete<MyContentController>();
    super.dispose();
  }

  /// The body for a destination. Every one is `const`, so rebuilding this list
  /// hands [IndexedStack] the same instances and the tabs keep their state.
  Widget _bodyFor(HomeTab tab) {
    switch (tab) {
      case HomeTab.discover:
        return const DiscoveryView();
      case HomeTab.feed:
        return const FeedView();
      case HomeTab.chat:
        return const ChatInboxView();
      case HomeTab.wallet:
        return const WalletView();
      case HomeTab.studio:
        return const ConsoleView();
      case HomeTab.social:
        return const SocialTab();
      case HomeTab.earnings:
        return const EarningsView();
      case HomeTab.profile:
        return const ProfileTab();
    }
  }

  @override
  Widget build(BuildContext context) {
    final tabs = _shell.tabs;

    return Scaffold(
      extendBody: true,
      backgroundColor: AppColors.background,
      body: Obx(
        () => IndexedStack(
          index: _shell.index.value,
          children: [for (final tab in tabs) _bodyFor(tab)],
        ),
      ),
      bottomNavigationBar: Obx(
        () => AppBottomNav(
          currentIndex: _shell.index.value,
          destinations: [
            for (final tab in tabs) NavDestination(tab.icon, tab.label),
          ],
          onTap: _shell.select,
        ),
      ),
    );
  }
}
