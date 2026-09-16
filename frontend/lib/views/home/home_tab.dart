import 'package:flutter/material.dart';

/// A destination in the authenticated shell.
///
/// The identity, icon and label live together because the alternative — a
/// list of widgets beside a parallel list of nav items — has to be kept in
/// step by hand, and silently mislabels a tab the moment it isn't.
///
/// Callers navigate by naming a destination, never by index: the two roles
/// show different tabs, so index `1` is Exclusive for a user and Chat for a
/// creator.
enum HomeTab {
  discover(Icons.explore_rounded, 'Discover'),
  feed(Icons.workspace_premium_rounded, 'Exclusive'),
  chat(Icons.chat_bubble_rounded, 'Chat'),
  wallet(Icons.account_balance_wallet_rounded, 'Wallet'),
  studio(Icons.dashboard_rounded, 'Studio'),
  social(Icons.dynamic_feed_rounded, 'Social'),
  earnings(Icons.payments_rounded, 'Earnings'),
  profile(Icons.person_rounded, 'Profile');

  const HomeTab(this.icon, this.label);

  final IconData icon;
  final String label;

  /// The user app: find someone, watch what you subscribe to, talk, pay.
  static const List<HomeTab> forUser = [
    discover,
    feed,
    chat,
    wallet,
    profile,
  ];

  /// The creator app: run your studio, publish, answer people, watch the money.
  static const List<HomeTab> forCreator = [
    studio,
    social,
    chat,
    earnings,
    profile,
  ];
}
