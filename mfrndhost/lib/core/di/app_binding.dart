import 'package:get/get.dart';

import '../../controllers/auth_controller.dart';
import '../../controllers/call_controller.dart';
import '../../controllers/call_history_controller.dart';
import '../../controllers/chat_inbox_controller.dart';
import '../../controllers/creator_profile_controller.dart';
import '../../controllers/discovery_controller.dart';
import '../../controllers/feed_controller.dart';
import '../../controllers/notifications_controller.dart';
import '../../controllers/otp_controller.dart';
import '../../controllers/provider_console_controller.dart';
import '../../controllers/subscriptions_controller.dart';
import '../../controllers/topup_controller.dart';
import '../../controllers/wallet_controller.dart';
import '../../controllers/withdrawal_controller.dart';
import '../../data/repositories/auth_repository.dart';
import '../../data/repositories/call_repository.dart';
import '../../data/repositories/chat_repository.dart';
import '../../data/repositories/content_repository.dart';
import '../../data/repositories/creator_repository.dart';
import '../../data/repositories/media_repository.dart';
import '../../data/repositories/notification_repository.dart';
import '../../data/repositories/provider_repository.dart';
import '../../data/repositories/subscription_repository.dart';
import '../../data/repositories/wallet_repository.dart';
import '../../data/repositories/withdrawal_repository.dart';
import '../media/upload_service.dart';
import '../network/api_client.dart';
import '../network/socket_service.dart';
import '../storage/auth_storage.dart';
import '../storage/challenge_storage.dart';

/// Registers the app-wide singletons with GetX.
///
/// A single [ApiClient] is shared so the bearer token set at login reaches
/// every request, and a single [SocketService] carries all realtime traffic —
/// `call:*` and `chat:*` ride the same connection.
///
/// The split between `put` and `lazyPut` here is deliberate and load-bearing.
/// Anything registered eagerly is constructed **before anyone has signed in**,
/// so a controller that fetches in `onInit` must be lazy — otherwise it fires
/// an unauthenticated request the moment the app boots. Creator-only
/// controllers are lazy for a second reason: `/api/provider/*` answers `403`
/// to a plain user, and that call should simply never happen.
class AppBinding extends Bindings {
  @override
  void dependencies() {
    // ── Infrastructure ────────────────────────────────────────────
    final api = Get.put<ApiClient>(ApiClient(), permanent: true);
    final socket = Get.put<SocketService>(SocketService(), permanent: true);
    final storage = Get.put<AuthStorage>(AuthStorage(), permanent: true);
    final challenges =
        Get.put<ChallengeStorage>(ChallengeStorage(), permanent: true);

    // ── Repositories ──────────────────────────────────────────────
    final authRepo =
        Get.put<AuthRepository>(AuthRepository(api), permanent: true);
    final walletRepo =
        Get.put<WalletRepository>(WalletRepository(api), permanent: true);
    final callRepo =
        Get.put<CallRepository>(CallRepository(api), permanent: true);
    // Permanent: the Profile row's unread badge and a foreground push both
    // reach it, not only the Notifications screen.
    Get.put<NotificationsController>(
      NotificationsController(repository: NotificationRepository(api)),
      permanent: true,
    );
    final creatorRepo =
        Get.put<CreatorRepository>(CreatorRepository(api), permanent: true);
    final contentRepo =
        Get.put<ContentRepository>(ContentRepository(api), permanent: true);
    final subscriptionRepo = Get.put<SubscriptionRepository>(
        SubscriptionRepository(api),
        permanent: true);
    final chatRepo =
        Get.put<ChatRepository>(ChatRepository(api), permanent: true);
    final mediaRepo =
        Get.put<MediaRepository>(MediaRepository(api), permanent: true);
    final providerRepo =
        Get.put<ProviderRepository>(ProviderRepository(api), permanent: true);
    final withdrawalRepo = Get.put<WithdrawalRepository>(
        WithdrawalRepository(api),
        permanent: true);

    final uploads = Get.put<UploadService>(
      UploadService(repository: mediaRepo),
      permanent: true,
    );

    // ── Session-critical controllers ──────────────────────────────
    // These must exist before the socket connects: CallController registers
    // the `call:*` handlers in its own onInit, and an incoming ring that
    // arrives before anyone has opened a screen must still be handled.
    final wallet = Get.put<WalletController>(WalletController(walletRepo),
        permanent: true);
    Get.put<CallController>(
      CallController(socket: socket, repository: callRepo, wallet: wallet),
      permanent: true,
    );
    Get.put<ChatInboxController>(
      ChatInboxController(
        repository: chatRepo,
        media: mediaRepo,
        socket: socket,
      ),
      permanent: true,
    );

    final auth = Get.put<AuthController>(
      AuthController(
        api: api,
        repository: authRepo,
        storage: storage,
        challenges: challenges,
        socket: socket,
      ),
      permanent: true,
    );
    Get.put<OtpController>(
      OtpController(
        repository: authRepo,
        auth: auth,
        challenges: challenges,
        provider: providerRepo,
        uploads: uploads,
      ),
      permanent: true,
    );

    // ── Screen controllers (built on first use, after sign-in) ─────
    Get.lazyPut<DiscoveryController>(
      () => DiscoveryController(creatorRepo),
      fenix: true,
    );
    Get.lazyPut<FeedController>(
      () => FeedController(content: contentRepo, wallet: wallet),
      fenix: true,
    );
    Get.lazyPut<SubscriptionsController>(
      () => SubscriptionsController(
        repository: subscriptionRepo,
        wallet: wallet,
      ),
      fenix: true,
    );
    Get.lazyPut<TopupController>(
      () => TopupController(repository: walletRepo, wallet: wallet),
      fenix: true,
    );
    Get.lazyPut<CallHistoryController>(
      () => CallHistoryController(repository: callRepo, media: mediaRepo),
      fenix: true,
    );

    // ── Creator-only (never constructed for a plain user) ──────────
    Get.lazyPut<ProviderConsoleController>(
      () => ProviderConsoleController(
        repository: providerRepo,
        uploads: uploads,
        media: mediaRepo,
        // The console owns the creator's rate card, so it is what teaches the
        // call layer what an incoming ring is worth — see
        // CallController.providerRateResolver.
        call: Get.find<CallController>(),
        // Hears the server switch the creator offline after missed calls.
        socket: socket,
      ),
      fenix: true,
    );
    Get.lazyPut<WithdrawalController>(
      () => WithdrawalController(
        repository: withdrawalRepo,
        console: Get.find<ProviderConsoleController>(),
      ),
      fenix: true,
    );
  }

  /// Builds the per-creator profile controller. It is tagged by creator id so
  /// two profiles open back-to-back never share state.
  static CreatorProfileController creatorProfile(String creatorId) {
    if (Get.isRegistered<CreatorProfileController>(tag: creatorId)) {
      return Get.find<CreatorProfileController>(tag: creatorId);
    }
    return Get.put<CreatorProfileController>(
      CreatorProfileController(
        creators: Get.find<CreatorRepository>(),
        content: Get.find<ContentRepository>(),
        subscriptions: Get.find<SubscriptionRepository>(),
        wallet: Get.find<WalletController>(),
      ),
      tag: creatorId,
    );
  }
}
