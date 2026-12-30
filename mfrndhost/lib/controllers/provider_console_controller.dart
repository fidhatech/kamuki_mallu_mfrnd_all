import 'dart:io';

import 'package:get/get.dart';

import '../core/notifications/push_service.dart';
import '../core/notifications/stay_online_service.dart';
import '../core/media/upload_service.dart';
import '../core/network/api_exception.dart';
import '../core/network/socket_service.dart';
import '../data/models/earnings_model.dart';
import '../data/models/media_model.dart';
import '../data/models/provider_profile_model.dart';
import '../data/models/subscription_model.dart';
import '../data/repositories/media_repository.dart';
import '../data/repositories/provider_repository.dart';
import 'call_controller.dart';

/// The creator's console: their profile, their rate card, their switches,
/// their earnings and their subscribers.
///
/// Two product facts shape this screen. A creator is **live from signup** —
/// `verification.state` defaults to `approved` and the only transition that
/// happens in practice is an admin suspension — so the home state is the
/// working console, not a waiting room. Prices are set by the platform's
/// admins, never by the creator, so there is no rate card here.
class ProviderConsoleController extends GetxController {
  ProviderConsoleController({
    required ProviderRepository repository,
    required UploadService uploads,
    required MediaRepository media,
    required CallController call,
    required SocketService socket,
  })  : _repo = repository,
        _uploads = uploads,
        _media = media,
        _call = call,
        _socket = socket;

  final ProviderRepository _repo;
  final UploadService _uploads;
  final MediaRepository _media;
  final CallController _call;
  final SocketService _socket;

  final Rxn<ProviderProfile> profile = Rxn<ProviderProfile>();
  final Rx<EarningsSummary> earnings = EarningsSummary.empty.obs;
  final RxList<SubscriberEntry> subscribers = <SubscriberEntry>[].obs;

  final RxBool loading = false.obs;
  final RxBool saving = false.obs;
  final RxBool loadingEarnings = false.obs;
  final RxBool loadingSubscribers = false.obs;
  final RxnString error = RxnString();

  /// Voice-sample upload progress, 0..1, or null when idle.
  final RxnDouble voiceUploadProgress = RxnDouble();

  /// Presigned URLs for the creator's own photos. `GET /api/provider/me`
  /// returns media **ids**, not URLs — only the public view embeds those — so
  /// the editor resolves them itself. They age out in minutes and are never
  /// persisted; the cache is keyed on the media id instead.
  final RxnString profilePhotoUrl = RxnString();
  final RxnString coverPhotoUrl = RxnString();

  /// Whether the server actually stored the separate audio / video switches
  /// on the last availability read. Detected from the payload rather than
  /// assumed: an older backend keeps a single `acceptingCalls`, and the
  /// console says so plainly instead of implying a split that callers cannot
  /// see. See Gap 16 in `BACKEND_REQUIREMENTS.md`.
  final RxBool perCallTypeAvailabilityStored = false.obs;

  String? _earningsCursor;
  String? _subscribersCursor;
  bool _subscribersExhausted = false;

  /// A suspended creator is hidden from discovery with calls and chat closed,
  /// and only an admin can lift it — re-uploading anything will not.
  bool get isSuspended => profile.value?.verification.isSuspended ?? false;

  /// The honest warning the console owes a creator: with push notifications
  /// unbuilt, a backgrounded app is a dead socket and an incoming call cannot
  /// ring the phone. Nothing the app does works around that.
  bool get mustStayInForeground => !PushService.instance.active.value;

  @override
  void onInit() {
    super.onInit();
    _socket.on('availability:changed', _onAvailabilityChanged);
  }

  @override
  void onClose() {
    _socket.off('availability:changed', _onAvailabilityChanged);
    super.onClose();
  }

  /// The server switched every toggle off after 3 calls in a row went
  /// unanswered (missed, declined, or dropped). The same news also arrives as
  /// an `availability_off` push for a phone whose app isn't open.
  void _onAvailabilityChanged(dynamic data) {
    load();
    if (data is Map && data['reason'] == 'missed_calls') {
      Get.snackbar(
        "You're offline now",
        'You missed ${data['missedCalls'] ?? 3} calls in a row, so calls and '
            'chat were switched off. Turn them back on when you are ready.',
        snackPosition: SnackPosition.BOTTOM,
        borderRadius: 14,
        duration: const Duration(seconds: 6),
      );
    }
  }

  // The first fetch belongs in onReady, not onInit: onInit runs synchronously
  // inside the build phase, and the `loading = true` below it would mark a
  // listening Obx dirty mid-build — which Flutter refuses, leaving the screen
  // black. onReady is GetX's post-frame hook and exists for exactly this.
  @override
  void onReady() {
    super.onReady();
    load();
  }

  Future<void> load() async {
    loading.value = true;
    error.value = null;
    try {
      _adopt(await _repo.me());
      await loadEarnings();
    } on ApiException catch (e) {
      // 403 here means a plain user reached a creator route — an app bug.
      error.value = e.message;
    } finally {
      loading.value = false;
    }
  }

  /// Stores a freshly read profile and keeps everything derived from it in
  /// step: the photo URLs the editor renders, whether the backend kept the
  /// per-type call switches, and the rate an incoming call is quoted at.
  void _adopt(ProviderProfile fresh) {
    profile.value = fresh;
    perCallTypeAvailabilityStored.value = fresh.availability.hasPerTypeFlags;
    // An incoming ring carries no money, so the creator's own earning rate
    // labels the call from the first second. Never the caller's price.
    _call.providerRateResolver = (callType) {
      final earn = fresh.earnings.forFeature(callType);
      return earn == null ? null : (earn: earn, blockSeconds: fresh.earnings.blockFor(callType));
    };
    // And which call types she is actually taking, so a video call she has
    // switched off is declined rather than rung.
    _call.providerAcceptsCallType = fresh.availability.acceptsCallType;
    // Any switch on means online, and online means the app keeps running in
    // the background to take the call.
    StayOnlineService.sync(online: fresh.availability.acceptsAnything);
    _resolvePhotoUrls(fresh);
  }

  /// Presigned GETs for the creator's own media. Failure is not an error
  /// worth a banner: a suspension hides the photo from everyone but the
  /// creator, and a `404` simply means it is gone.
  Future<void> _resolvePhotoUrls(ProviderProfile fresh) async {
    Future<void> resolve(String? mediaId, RxnString into) async {
      if (mediaId == null || mediaId.isEmpty) {
        into.value = null;
        return;
      }
      try {
        final ref = await _media.viewUrl(mediaId);
        into.value = ref.url.isEmpty ? null : ref.url;
      } catch (_) {
        // A `404` covers deleted, unconfirmed and expired; a suspension hides
        // the file from the presign too. Either way there is nothing to draw.
        into.value = null;
      }
    }

    await Future.wait([
      resolve(fresh.profilePhotoId, profilePhotoUrl),
      resolve(fresh.coverPhotoId, coverPhotoUrl),
    ]);
  }

  // ── Earnings ──────────────────────────────────────────────────────

  Future<void> loadEarnings({bool more = false}) async {
    if (loadingEarnings.value) return;
    loadingEarnings.value = true;
    try {
      final page = await _repo.earnings(cursor: more ? _earningsCursor : null);
      if (more) {
        final seen = earnings.value.transactions.map((t) => t.id).toSet();
        earnings.value = EarningsSummary(
          balance: page.balance,
          totals: page.totals,
          transactions: [
            ...earnings.value.transactions,
            ...page.transactions.where((t) => !seen.contains(t.id)),
          ],
          nextCursor: page.nextCursor,
        );
      } else {
        earnings.value = page;
      }
      _earningsCursor = page.nextCursor;
    } on ApiException catch (e) {
      error.value = e.message;
    } finally {
      loadingEarnings.value = false;
    }
  }

  // ── Subscribers ───────────────────────────────────────────────────

  Future<void> loadSubscribers({bool more = false}) async {
    if (loadingSubscribers.value) return;
    if (more && _subscribersExhausted) return;
    loadingSubscribers.value = true;
    try {
      final page =
          await _repo.subscribers(cursor: more ? _subscribersCursor : null);
      if (more) {
        final seen = subscribers.map((s) => s.subscriptionId).toSet();
        subscribers.addAll(
          page.items.where((s) => !seen.contains(s.subscriptionId)),
        );
      } else {
        subscribers.assignAll(page.items);
      }
      _subscribersCursor = page.nextCursor;
      _subscribersExhausted = !page.hasMore;
    } on ApiException catch (e) {
      error.value = e.message;
    } finally {
      loadingSubscribers.value = false;
    }
  }

  /// Per-feature rule: `open` or `subscribers_only`.
  Future<String?> saveAccess(
      {String? audio, String? video, String? chat}) async {
    saving.value = true;
    try {
      _adopt(await _repo.updateAccess(audio: audio, video: video, chat: chat));
      return null;
    } on ApiException catch (e) {
      return e.message;
    } finally {
      saving.value = false;
    }
  }

  /// Availability is its own switch, not a status derived from the socket: a
  /// creator can be connected and still not accepting calls.
  ///
  /// Audio and video are independent: a creator who will take a voice call but
  /// not a video one turns [video] off and keeps [audio] on, and the user app
  /// then offers only the audio button. The combined `acceptingCalls` the
  /// backend owns is derived from the two rather than set by hand.
  Future<String?> setAvailability(
      {bool? audio, bool? video, bool? chats}) async {
    final current = profile.value;
    if (current == null) return null;

    final nextAudio = audio ?? current.availability.acceptingAudioCalls;
    final nextVideo = video ?? current.availability.acceptingVideoCalls;

    // Optimistic — a toggle that lags a network round-trip feels broken.
    profile.value = current.copyWith(
      availability: current.availability.copyWith(
        acceptingAudioCalls: nextAudio,
        acceptingVideoCalls: nextVideo,
        acceptingChats: chats,
      ),
    );
    // Started from the tap itself, while the app is certainly in the
    // foreground — Android refuses to start the service from the background.
    StayOnlineService.sync(online: profile.value!.availability.acceptsAnything);
    try {
      _adopt(await _repo.updateAvailability(
        acceptingChats: chats,
        acceptingAudioCalls: audio == null && video == null ? null : nextAudio,
        acceptingVideoCalls: audio == null && video == null ? null : nextVideo,
      ));
      return null;
    } on ApiException catch (e) {
      profile.value = current; // roll back to what the server last confirmed
      StayOnlineService.sync(online: current.availability.acceptsAnything);
      return e.message;
    }
  }

  // ── Profile ───────────────────────────────────────────────────────

  /// Partial by design — only what the editor changed is sent, and anything
  /// omitted is left alone server-side. `bio` is capped at 500 characters and
  /// `dateOfBirth` must be 18+; both come back as a `400` whose message is
  /// already the right sentence to show.
  Future<String?> saveProfile({
    String? displayName,
    String? bio,
    String? gender,
    DateTime? dateOfBirth,
    List<String>? languages,
    List<String>? categories,
    String? profilePhotoId,
    String? coverPhotoId,
  }) async {
    saving.value = true;
    try {
      _adopt(await _repo.updateProfile(
        displayName: displayName,
        bio: bio,
        gender: gender,
        dateOfBirth: dateOfBirth,
        languages: languages,
        categories: categories,
        profilePhotoId: profilePhotoId,
        coverPhotoId: coverPhotoId,
      ));
      return null;
    } on ApiException catch (e) {
      return e.message;
    } finally {
      saving.value = false;
    }
  }

  /// Uploads a photo and attaches it. The creator sees it instantly; nobody
  /// else does until moderation clears it, so the editor badges it "pending
  /// review" rather than implying it is already public.
  Future<String?> uploadPhoto(File file, {required bool isCover}) async {
    try {
      final mediaId = await _uploads.upload(
        file: file,
        kind: isCover ? MediaKind.coverPhoto : MediaKind.profilePhoto,
      );
      return await saveProfile(
        profilePhotoId: isCover ? null : mediaId,
        coverPhotoId: isCover ? mediaId : null,
      );
    } on ApiException catch (e) {
      return e.message;
    } catch (e) {
      return 'Upload failed. Please try again.';
    }
  }

  /// Wizard step: marks pricing + availability done. One-way — see
  /// `ProviderRepository.completeOnboarding`.
  Future<String?> completeOnboarding() async {
    try {
      _adopt(await _repo.completeOnboarding());
      return null;
    } on ApiException catch (e) {
      return e.message;
    }
  }

  /// Records a voice sample. This deliberately does **not** change the
  /// verification state in either direction — a live creator stays live, and
  /// a suspended one cannot lift the suspension by re-uploading.
  Future<String?> uploadVoiceSample(File file) async {
    voiceUploadProgress.value = 0;
    try {
      final mediaId = await _uploads.upload(
        file: file,
        kind: MediaKind.voiceSample,
        onProgress: (p) => voiceUploadProgress.value = p.fraction,
      );
      _adopt(await _repo.submitVoiceSample(mediaId));
      return null;
    } on ApiException catch (e) {
      return e.message;
    } catch (e) {
      return 'Couldn\'t upload that recording. Please try again.';
    } finally {
      voiceUploadProgress.value = null;
    }
  }
}
