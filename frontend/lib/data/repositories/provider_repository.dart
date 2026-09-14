import '../../core/config/app_config.dart';
import '../../core/constants/api_constants.dart';
import '../../core/network/api_client.dart';
import '../../core/network/api_exception.dart';
import '../models/creator_model.dart';
import '../models/earnings_model.dart';
import '../models/paginated.dart';
import '../models/provider_profile_model.dart';
import '../models/subscription_model.dart';

/// The creator's own console. Every route under `/api/provider` requires the
/// `service_provider` role — a plain user hitting them gets `403`, which is
/// an app bug rather than a user problem.
class ProviderRepository {
  ProviderRepository(this._api);

  final ApiClient _api;

  Future<ProviderProfile> me() async {
    final json = await _api.get(ApiConstants.providerMe);
    return ProviderProfile.fromJson(json);
  }

  /// All four `PATCH` endpoints are partial — send only what changed;
  /// omitted fields are untouched. All return the full profile.
  Future<ProviderProfile> updateProfile({
    String? displayName,
    String? bio,
    String? gender,
    DateTime? dateOfBirth,
    List<String>? languages,
    List<String>? categories,
    String? profilePhotoId,
    String? coverPhotoId,
  }) async {
    final json = await _api.patch(ApiConstants.providerMe, body: {
      if (displayName != null) 'displayName': displayName,
      if (bio != null) 'bio': bio,
      if (gender != null) 'gender': gender,
      if (dateOfBirth != null)
        'dateOfBirth': dateOfBirth.toUtc().toIso8601String(),
      if (languages != null) 'languages': languages,
      if (categories != null) 'categories': categories,
      if (profilePhotoId != null) 'profilePhotoId': profilePhotoId,
      if (coverPhotoId != null) 'coverPhotoId': coverPhotoId,
    });
    return ProviderProfile.fromJson(json);
  }

  /// **Whole credits only.** A creator typing `2.5` gets a `400` — and the
  /// reason matters: a fractional rate would not fail at save time, it would
  /// fail at every billing tick, silently. `0` is legitimate and means free.
  ///
  /// A price change does not affect anything already running: calls and chat
  /// sessions snapshot the rate when they start, and subscriptions and
  /// unlocks snapshot the price when bought.
  Future<ProviderProfile> updatePricing(CreatorPricing pricing) async {
    final json = await _api.patch(
      ApiConstants.providerPricing,
      body: pricing.toJson(),
    );
    return ProviderProfile.fromJson(json);
  }

  /// `PATCH /api/provider/me/pricing-schedule` — the full schedule, replaced
  /// wholesale each save (not a diff against the previous one, unlike the
  /// other four `PATCH` endpoints). An empty list clears it back to flat
  /// pricing only. The server re-sorts and validates non-overlap; the
  /// returned profile's `pricing.timeSlots` is the normalized copy to adopt,
  /// not necessarily byte-identical to what was sent.
  Future<ProviderProfile> updatePricingSchedule(
    List<PricingTimeSlot> slots,
  ) async {
    final json = await _api.patch(
      ApiConstants.providerPricingSchedule,
      body: {'timeSlots': slots.map((s) => s.toJson()).toList()},
    );
    return ProviderProfile.fromJson(json);
  }

  /// Each feature is `open` or `subscribers_only`.
  Future<ProviderProfile> updateAccess({
    String? audio,
    String? video,
    String? chat,
  }) async {
    final json = await _api.patch(ApiConstants.providerAccess, body: {
      if (audio != null) 'audio': audio,
      if (video != null) 'video': video,
      if (chat != null) 'chat': chat,
    });
    return ProviderProfile.fromJson(json);
  }

  /// Availability is separate from being online: a creator can be connected
  /// but not accepting calls, which produces `creator_unavailable`, not
  /// "offline".
  ///
  /// Audio and video are sent as their own switches, alongside the combined
  /// `acceptingCalls` the backend owns today (true when either type is on) so
  /// a server that does not yet know about the split still ends up in a
  /// consistent state. If that server validates its body strictly and rejects
  /// the extra keys with a `400`, the request is retried with the two fields
  /// it does know — a creator turning video off must not hit a dead toggle
  /// while the backend catches up. See Gap 16 in `BACKEND_REQUIREMENTS.md`.
  Future<ProviderProfile> updateAvailability({
    bool? acceptingChats,
    bool? acceptingAudioCalls,
    bool? acceptingVideoCalls,
  }) async {
    final acceptingCalls =
        (acceptingAudioCalls == null && acceptingVideoCalls == null)
            ? null
            : (acceptingAudioCalls ?? false) || (acceptingVideoCalls ?? false);

    final known = <String, dynamic>{
      if (acceptingCalls != null) 'acceptingCalls': acceptingCalls,
      if (acceptingChats != null) 'acceptingChats': acceptingChats,
    };
    final body = <String, dynamic>{
      ...known,
      if (acceptingAudioCalls != null)
        'acceptingAudioCalls': acceptingAudioCalls,
      if (acceptingVideoCalls != null)
        'acceptingVideoCalls': acceptingVideoCalls,
    };

    try {
      final json =
          await _api.patch(ApiConstants.providerAvailability, body: body);
      return ProviderProfile.fromJson(json);
    } on ApiException catch (e) {
      if (e.statusCode != 400 || known.isEmpty || known.length == body.length) {
        rethrow;
      }
      final json =
          await _api.patch(ApiConstants.providerAvailability, body: known);
      return ProviderProfile.fromJson(json);
    }
  }

  /// `POST /api/provider/me/complete-onboarding` — the wizard's last step.
  /// One-way: pricing defaults to all-zero and availability defaults to
  /// accepting everything, so neither tells the server the creator actually
  /// visited those steps rather than sitting on defaults. This does.
  Future<ProviderProfile> completeOnboarding() async {
    final json = await _api.post(ApiConstants.providerCompleteOnboarding);
    return ProviderProfile.fromJson(json);
  }

  /// `POST /api/provider/me/verification` records a voice sample and
  /// **nothing else** — it deliberately does not change `verification.state`.
  /// A live creator who replaces their sample stays live; a suspended one
  /// cannot lift the suspension by re-uploading.
  Future<ProviderProfile> submitVoiceSample(String voiceSampleId) async {
    final json = await _api.post(
      ApiConstants.providerVerification,
      body: {'voiceSampleId': voiceSampleId},
    );
    return ProviderProfile.fromJson(json);
  }

  /// `GET /api/provider/me/earnings` — balance, all-time totals per stream,
  /// and a cursor-paginated ledger that includes debits.
  Future<EarningsSummary> earnings({String? cursor}) async {
    final json = await _api.get(
      ApiConstants.providerEarnings,
      query: {'cursor': cursor, 'limit': AppConfig.pageSize},
    );
    return EarningsSummary.fromJson(json);
  }

  /// Includes subscribers who have cancelled but whose paid period has not
  /// run out — they still have access, and they are still subscribers.
  Future<Paginated<SubscriberEntry>> subscribers({String? cursor}) async {
    final json = await _api.get(
      ApiConstants.providerSubscribers,
      query: {'cursor': cursor, 'limit': AppConfig.pageSize},
    );
    return Paginated.fromJson(json, 'subscribers', SubscriberEntry.fromJson);
  }
}
