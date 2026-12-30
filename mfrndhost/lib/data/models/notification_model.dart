/// One row of Profile → Notifications (`GET /api/notifications`).
///
/// [data] is the push's own payload — the ids a tap deep-links with — so the
/// list and a tapped push open exactly the same place
/// (PushService.openNotification).
class AppNotification {
  const AppNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.data,
    required this.read,
    required this.createdAt,
  });

  final String id;
  final String type;
  final String title;
  final String body;
  final Map<String, dynamic> data;
  final bool read;
  final DateTime createdAt;

  /// What [PushService.openNotification] routes on: the push payload shape,
  /// `type` included.
  Map<String, dynamic> get payload => {...data, 'type': type};

  AppNotification copyWith({bool? read}) => AppNotification(
        id: id,
        type: type,
        title: title,
        body: body,
        data: data,
        read: read ?? this.read,
        createdAt: createdAt,
      );

  factory AppNotification.fromJson(Map<String, dynamic> json) {
    final raw = json['data'];
    return AppNotification(
      id: '${json['id']}',
      type: '${json['type'] ?? ''}',
      title: '${json['title'] ?? ''}',
      body: '${json['body'] ?? ''}',
      data: raw is Map
          ? raw.map((k, v) => MapEntry(k.toString(), v))
          : const <String, dynamic>{},
      read: json['read'] == true,
      createdAt: DateTime.tryParse('${json['createdAt']}') ?? DateTime.now(),
    );
  }
}
