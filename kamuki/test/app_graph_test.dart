// Imports the whole app graph so `flutter test` acts as a compile check.
import 'package:kamuki/main.dart';
import 'package:kamuki/core/di/app_binding.dart';
import 'package:kamuki/views/home/home_shell.dart';
import 'package:kamuki/views/creator_console/console_view.dart';
import 'package:kamuki/views/creator_console/create_post_view.dart';
import 'package:kamuki/views/creator_console/withdraw_view.dart';
import 'package:kamuki/views/chat/chat_thread_view.dart';
import 'package:kamuki/views/content/post_detail_view.dart';
import 'package:kamuki/views/wallet/topup_view.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('every screen in the app compiles and can be referenced', () {
    expect(KamukiApp, isNotNull);
    expect(AppBinding, isNotNull);
    expect(HomeShell, isNotNull);
    expect(ConsoleView, isNotNull);
    expect(CreatePostView, isNotNull);
    expect(WithdrawView, isNotNull);
    expect(ChatThreadView, isNotNull);
    expect(PostDetailView, isNotNull);
    expect(TopupView, isNotNull);
  });
}
