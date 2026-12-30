/// Every list endpoint in this API is cursor-paginated: send `limit`, get back
/// `nextCursor`, pass that cursor for the next page. `nextCursor == null`
/// means you are at the end. There is no `page`/`offset` anywhere.
///
/// Cursors are opaque — never parsed, constructed or persisted beyond the
/// current scroll session.
class Paginated<T> {
  const Paginated({required this.items, this.nextCursor});

  final List<T> items;
  final String? nextCursor;

  bool get hasMore => nextCursor != null && nextCursor!.isNotEmpty;

  static Paginated<T> empty<T>() => Paginated<T>(items: const [], nextCursor: null);

  /// Decodes `{ "<key>": [...], "nextCursor": "..." }`.
  static Paginated<T> fromJson<T>(
    Map<String, dynamic> json,
    String key,
    T Function(Map<String, dynamic>) parse,
  ) {
    final raw = (json[key] as List?) ?? const [];
    final cursor = json['nextCursor'];
    return Paginated<T>(
      items: raw
          .whereType<Map>()
          .map((e) => parse(e.map((k, v) => MapEntry(k.toString(), v))))
          .toList(),
      nextCursor: cursor is String && cursor.isNotEmpty ? cursor : null,
    );
  }
}
