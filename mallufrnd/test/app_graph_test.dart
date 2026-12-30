// Imports the whole app graph so `flutter test` acts as a compile check.
import 'package:fidha_dating_app/main.dart';
import 'package:fidha_dating_app/core/di/app_binding.dart';
import 'package:fidha_dating_app/views/home/home_shell.dart';
import 'package:fidha_dating_app/views/creator_console/console_view.dart';
import 'package:fidha_dating_app/views/creator_console/create_post_view.dart';
import 'package:fidha_dating_app/views/creator_console/withdraw_view.dart';
import 'package:fidha_dating_app/views/chat/chat_thread_view.dart';
import 'package:fidha_dating_app/views/content/post_detail_view.dart';
import 'package:fidha_dating_app/views/wallet/topup_view.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('every screen in the app compiles and can be referenced', () {
    expect(MalluFriendApp, isNotNull);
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
