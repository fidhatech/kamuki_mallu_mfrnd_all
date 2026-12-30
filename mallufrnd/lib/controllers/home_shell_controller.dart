import 'package:get/get.dart';

import '../views/home/home_tab.dart';

/// Which tab the authenticated shell is showing.
///
/// This exists so a screen *inside* a tab can send the user to a different
/// tab. The obvious alternative — pushing the other screen as a route — looks
/// right until you try it: the tab bodies have no `Scaffold` of their own, so
/// a pushed one renders without the bottom bar, and the bar underneath stays
/// highlighted on the tab you left. "Browse creators" from an empty inbox has
/// to *switch* to Discover, not stack a second copy of it on top.
class HomeShellController extends GetxController {
  HomeShellController({required this.isCreator});

  final bool isCreator;

  /// The destinations for this account's role, in bar order.
  late final List<HomeTab> tabs =
      isCreator ? HomeTab.forCreator : HomeTab.forUser;

  final RxInt index = 0.obs;

  HomeTab get current => tabs[index.value.clamp(0, tabs.length - 1)];

  /// Selects [tab]. A destination this role does not have is ignored rather
  /// than throwing or silently landing somewhere else — a creator has no
  /// Discover tab, and a stray call should not bounce them into Studio.
  void go(HomeTab tab) {
    final target = tabs.indexOf(tab);
    if (target >= 0) index.value = target;
  }

  void select(int i) {
    if (i >= 0 && i < tabs.length) index.value = i;
  }
}
