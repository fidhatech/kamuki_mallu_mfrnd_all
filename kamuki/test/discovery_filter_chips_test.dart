// The discovery chip row is one choice, not four toggles.
//
// It used to be an Online *toggle* beside three sort chips, so Online and
// Popular could both read as selected — which made Online look like it had
// been ignored. Picking one chip now clears the rest, and the query that goes
// to the server carries exactly that one answer.

import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:kamuki/core/network/socket_service.dart';
import 'package:kamuki/controllers/discovery_controller.dart';
import 'package:kamuki/core/network/api_client.dart';
import 'package:kamuki/data/repositories/creator_repository.dart';

/// Records the query of every discovery request, so "what did the server
/// actually get asked" is answerable rather than inferred from the chips.
class _Harness {
  final List<Map<String, String>> queries = [];

  late final DiscoveryController controller = DiscoveryController(
    CreatorRepository(
      ApiClient(
        httpClient: MockClient((request) async {
          if (request.url.path.endsWith('/api/creators')) {
            queries.add(request.url.queryParameters);
          }
          return http.Response(
            jsonEncode({'creators': [], 'nextCursor': null}),
            200,
          );
        }),
      ),
    ),
    SocketService(),
  );

  Map<String, String> get lastQuery => queries.last;
}

void main() {
  setUp(() => Get.testMode = true);
  tearDown(Get.reset);

  test('exactly one chip is active, and Popular is where it starts', () {
    final harness = _Harness();
    expect(harness.controller.activeChip, 'popular');
  });

  test('picking Online drops the sort chip, and vice versa', () async {
    final harness = _Harness();
    final controller = harness.controller;

    controller.selectChip('new');
    await Future<void>.delayed(Duration.zero);
    expect(controller.activeChip, 'new');
    expect(controller.filters.value.onlineOnly, isFalse);
    expect(harness.lastQuery['sort'], 'new');
    expect(harness.lastQuery.containsKey('online'), isFalse);

    controller.selectChip(DiscoveryController.onlineChip);
    await Future<void>.delayed(Duration.zero);
    expect(controller.activeChip, DiscoveryController.onlineChip);
    expect(harness.lastQuery['online'], 'true');
    // The ordering falls back to the default rather than keeping `new`, so the
    // row cannot end up describing a state no chip is lit for.
    expect(harness.lastQuery['sort'], 'popular');

    controller.selectChip('price');
    await Future<void>.delayed(Duration.zero);
    expect(controller.activeChip, 'price');
    expect(controller.filters.value.onlineOnly, isFalse);
    expect(harness.lastQuery.containsKey('online'), isFalse);
  });

  test('re-picking the active chip does not refetch', () async {
    final harness = _Harness();
    harness.controller.selectChip('new');
    await Future<void>.delayed(Duration.zero);
    final before = harness.queries.length;

    harness.controller.selectChip('new');
    await Future<void>.delayed(Duration.zero);
    expect(harness.queries.length, before);
  });

  test('the sheet can still combine online with a sort', () async {
    final harness = _Harness();
    final controller = harness.controller;

    // What the filter sheet hands back — the chips are a shortcut, not the
    // only way to set these.
    controller.applyFilters(
      const CreatorFilters(onlineOnly: true, sort: 'price'),
    );
    await Future<void>.delayed(Duration.zero);

    expect(harness.lastQuery['online'], 'true');
    expect(harness.lastQuery['sort'], 'price');
    // Only Online lights up: two lit chips is the thing this row no longer does.
    expect(controller.activeChip, DiscoveryController.onlineChip);
  });
}
