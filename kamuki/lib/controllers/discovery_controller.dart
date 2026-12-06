import 'dart:async';

import 'package:get/get.dart';

import '../core/network/api_exception.dart';
import '../core/network/socket_service.dart';
import '../data/models/creator_model.dart';
import '../data/repositories/creator_repository.dart';
import '../core/utils/billing_units.dart';

/// The discovery screen: a cursor-paginated, filterable list of creators.
///
/// Two things drive the design. Presence is **not pushed** — `online` is a
/// point-in-time snapshot from the API server's memory — so the first page is
/// re-fetched whenever the screen regains focus rather than trusted from a
/// ten-minute-old list. And pagination is cursor-based everywhere in this API:
/// there is no page or offset, because these lists are written to constantly
/// and an offset would re-show one row and silently skip another.
class DiscoveryController extends GetxController {
  DiscoveryController(this._repo, this._socket);

  final CreatorRepository _repo;
  final SocketService _socket;

  /// The server announces a creator coming online, going offline, switching
  /// availability, or starting / ending a call (`busy`) as `creators:changed`.
  /// Page one is re-fetched, debounced so a burst costs one request.
  static const _changedEvent = 'creators:changed';
  static const _callErrorEvent = 'call:error';

  /// `call:error` codes that mean the card that offered the call was stale.
  static const _staleCodes = {'provider_offline', 'creator_unavailable', 'busy'};
  static const _changedDebounce = Duration(milliseconds: 1500);
  Timer? _changedTimer;

  final RxList<CreatorSummary> creators = <CreatorSummary>[].obs;
  final Rx<CreatorFilters> filters = const CreatorFilters().obs;

  final RxBool loading = false.obs;
  final RxBool loadingMore = false.obs;
  final RxnString error = RxnString();

  String? _cursor;
  bool _exhausted = false;

  /// Guards against a refresh landing while an older one is still in flight
  /// and appending its stale page underneath.
  int _generation = 0;

  bool get hasMore => !_exhausted;
  bool get isEmpty => creators.isEmpty && !loading.value;

  // The first fetch belongs in onReady, not onInit: onInit runs synchronously
  // inside the build phase, and the `loading = true` below it would mark a
  // listening Obx dirty mid-build — which Flutter refuses, leaving the screen
  // black. onReady is GetX's post-frame hook and exists for exactly this.
  @override
  void onReady() {
    super.onReady();
    _socket.on(_changedEvent, _onCreatorsChanged);
    _socket.on(_callErrorEvent, _onCallError);
    // Events sent while this phone was disconnected are gone for good.
    _socket.addConnectListener(_onReconnect);
    refreshList();
  }

  @override
  void onClose() {
    _socket.off(_changedEvent, _onCreatorsChanged);
    _socket.off(_callErrorEvent, _onCallError);
    _socket.removeConnectListener(_onReconnect);
    _changedTimer?.cancel();
    super.onClose();
  }

  void _onCreatorsChanged(dynamic _) {
    _changedTimer?.cancel();
    _changedTimer = Timer(_changedDebounce, refreshList);
  }

  void _onReconnect() => _onCreatorsChanged(null);

  void _onCallError(dynamic data) {
    final code = data is Map ? data['code']?.toString() : null;
    if (_staleCodes.contains(code)) refreshList();
  }

  /// Replaces the whole list from page one. Safe to call on every screen
  /// focus — it is the only way `online` stays honest.
  Future<void> refreshList() async {
    final generation = ++_generation;
    loading.value = true;
    error.value = null;
    try {
      final page = await _repo.discover(filters: filters.value);
      if (generation != _generation) return; // superseded
      creators.assignAll(page.items);
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
    } on ApiException catch (e) {
      if (generation != _generation) return;
      error.value = e.message;
    } finally {
      if (generation == _generation) loading.value = false;
    }
  }

  /// Appends the next page. A no-op once the cursor comes back null.
  Future<void> loadMore() async {
    if (_exhausted || loadingMore.value || loading.value) return;
    final generation = _generation;
    loadingMore.value = true;
    try {
      final page = await _repo.discover(
        filters: filters.value,
        cursor: _cursor,
      );
      if (generation != _generation) return;
      // De-duplicate defensively: a creator can be written to mid-scroll and
      // a cursor page is not a snapshot.
      final seen = creators.map((c) => c.id).toSet();
      creators.addAll(page.items.where((c) => !seen.contains(c.id)));
      _cursor = page.nextCursor;
      _exhausted = !page.hasMore;
    } on ApiException catch (e) {
      if (generation == _generation) error.value = e.message;
    } finally {
      if (generation == _generation) loadingMore.value = false;
    }
  }

  void applyFilters(CreatorFilters next) {
    filters.value = next;
    refreshList();
  }

  /// The chip row's key for "online creators", which is a filter rather than
  /// an ordering — hence its own name instead of a fourth `sort` value.
  static const onlineChip = 'online';

  /// Which chip the bar should draw as selected. Exactly one always is:
  /// `sort` always has a value, and `popular` is the default.
  String get activeChip =>
      filters.value.onlineOnly ? onlineChip : filters.value.sort;

  /// Picks one chip, and only one.
  ///
  /// The row used to be an Online toggle sitting beside three sort chips, so
  /// two of the four could read as active at once — which made "Online" look
  /// like it had been ignored when Popular stayed lit beside it. They are four
  /// answers to a single question, so selecting one now clears the rest.
  /// Anyone who genuinely wants online *and* cheapest still has both in the
  /// filter sheet, which is where combining belongs.
  void selectChip(String chip) {
    final current = filters.value;
    // Re-picking what is already picked would refetch the same page.
    if (chip == activeChip) return;
    applyFilters(
      chip == onlineChip
          ? current.copyWith(onlineOnly: true, sort: 'popular')
          : current.copyWith(onlineOnly: false, sort: chip),
    );
  }

  void clearFilters() => applyFilters(const CreatorFilters());

  /// Called after a block: the creator disappears from every list
  /// immediately, so drop the row rather than waiting for the next fetch.
  void removeCreator(String creatorId) =>
      creators.removeWhere((c) => c.id == creatorId);

  // ── Calling straight from a card ──────────────────────────────────

  /// `"<creatorId>:<callType>"` while a card's call button is working out what
  /// it is allowed to do, so only that one pill shows a spinner.
  final RxnString preparingCall = RxnString();

  /// The call type being checked for this creator, or null. Read inside the
  /// card's own `Obx` so one pill's spinner does not rebuild the whole grid.
  String? preparingTypeFor(String creatorId) {
    final pending = preparingCall.value;
    if (pending == null || !pending.startsWith('$creatorId:')) return null;
    return pending.substring(creatorId.length + 1);
  }

  /// What tapping audio or video on a discovery card should actually do.
  ///
  /// A card carries the creator's *rules* (`access`) and prices, never a
  /// verdict for this viewer — so the button cannot decide anything itself. It
  /// asks `GET /api/creators/{id}`, which answers "can this user do this right
  /// now, and if not, why", and the result is returned as a single plan the
  /// view switches on. This is the same rule the profile screen follows: the
  /// app never compares a balance to a rate, and never re-orders the reasons.
  Future<CardCallPlan> prepareCall(String creatorId, String callType) async {
    preparingCall.value = '$creatorId:$callType';
    try {
      final profile = await _repo.profile(creatorId);

      // The creator's own per-type switch comes first. The backend still
      // stores one combined `acceptingCalls`, so a creator who turned video
      // off can still get an `allowed` video verdict — honouring their switch
      // is the client's job until the server knows about the split.
      if (!profile.availability.acceptsCallType(callType)) {
        return CardCallPlan(
          kind: CardCallKind.unavailable,
          message: '${profile.displayName} isn\'t taking '
              '${callType == 'video' ? 'video' : 'audio'} calls right now.',
        );
      }

      final verdict = profile.verdict(callType);
      if (verdict.allowed) {
        return CardCallPlan(
          kind: CardCallKind.start,
          name: profile.displayName,
          rate: verdict.rate ?? profile.pricing.rateFor(callType),
        );
      }

      switch (verdict.reason) {
        case AccessReason.subscriptionRequired:
          return CardCallPlan(
            kind: CardCallKind.subscribe,
            name: profile.displayName,
            message: '${profile.displayName} keeps '
                '${callType == 'video' ? 'video calls' : 'audio calls'} for '
                'subscribers.',
          );
        case AccessReason.insufficientBalance:
          return CardCallPlan(
            kind: CardCallKind.topUp,
            name: profile.displayName,
            rate: verdict.rate,
            message: 'You need at least ${verdict.rate ?? 0} coins for one '
                '${perBlock(profile.pricing.blockFor(callType))}.',
          );
        case AccessReason.blocked:
          // Never explained, and never sold anything — just gone.
          return const CardCallPlan(kind: CardCallKind.gone);
        case AccessReason.creatorUnavailable:
        case AccessReason.unknown:
        case null:
          return const CardCallPlan(
            kind: CardCallKind.unavailable,
            message: 'Not available right now.',
          );
      }
    } on ApiException catch (e) {
      // 403 blocked · 404 gone or suspended — the app does not distinguish.
      if (e.statusCode == 403 || e.statusCode == 404) {
        return const CardCallPlan(kind: CardCallKind.gone);
      }
      return CardCallPlan(kind: CardCallKind.failed, message: e.message);
    } finally {
      preparingCall.value = null;
    }
  }
}

/// The one thing a card's call button should do, decided by the server.
enum CardCallKind {
  /// Ring them, at [CardCallPlan.rate] a minute.
  start,

  /// A subscription is what unlocks it — not credits.
  subscribe,

  /// Credits are what unlocks it — not a subscription.
  topUp,

  /// Nothing the user can do fixes it. Say so, offer no remedy.
  unavailable,

  /// Blocked, suspended or deleted: drop the row and move on silently.
  gone,

  /// The request itself failed. Show [CardCallPlan.message] and let them retry.
  failed,
}

class CardCallPlan {
  const CardCallPlan({
    required this.kind,
    this.name,
    this.rate,
    this.message,
  });

  final CardCallKind kind;
  final String? name;
  final int? rate;
  final String? message;
}
