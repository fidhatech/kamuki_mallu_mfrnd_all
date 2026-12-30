import '../repositories/creator_repository.dart';
import 'creator_model.dart';

/// Three profiles that live in the app, not on the server: always listed as
/// online at the top of discovery, and always "busy on another call" when
/// rung. They never reach the API — no profile fetch, no call, no charge.
class HouseCreators {
  HouseCreators._();

  static const _prefix = 'house:';

  static bool isHouse(String creatorId) => creatorId.startsWith(_prefix);

  static const List<CreatorSummary> all = [
    CreatorSummary(
      id: '${_prefix}1',
      name: 'Anjali',
      displayName: 'Anjali',
      age: 23,
      online: true,
      languages: ['malayalam', 'english'],
      photoAsset: 'assets/profile/profile_one.jpeg',
      availability: _available,
    ),
    CreatorSummary(
      id: '${_prefix}2',
      name: 'Meera',
      displayName: 'Meera',
      age: 24,
      online: true,
      languages: ['malayalam', 'tamil'],
      photoAsset: 'assets/profile/profile_two.jpeg',
      availability: _available,
    ),
    CreatorSummary(
      id: '${_prefix}3',
      name: 'Diya',
      displayName: 'Diya',
      age: 22,
      online: true,
      languages: ['malayalam', 'hindi'],
      photoAsset: 'assets/profile/profile_three.jpeg',
      availability: _available,
    ),
  ];

  static const _available = CreatorAvailability(
    acceptingCalls: true,
    acceptingAudioCalls: true,
    acceptingVideoCalls: true,
  );

  /// Shown when the card's call buttons need a rate to draw: the real
  /// creators' rate card when there is one on screen, so the house cards
  /// never advertise a price nobody else charges.
  static const _fallbackPricing = CreatorPricing(audioPerMinute: 10, videoPerMinute: 30);

  /// The house profiles that match [filters], priced like [like].
  ///
  /// Only the language chip narrows them; a category, price or content
  /// filter hides them, since they have none of those to match on.
  static List<CreatorSummary> matching(
    CreatorFilters filters, {
    CreatorPricing? like,
  }) {
    final otherFilters = filters.activeCount > 0;
    if (otherFilters) return const [];
    final pricing = (like?.audioPerMinute != null && like?.videoPerMinute != null)
        ? like!
        : _fallbackPricing;
    return [
      for (final c in all)
        if (filters.language == null || c.languages.contains(filters.language))
          CreatorSummary(
            id: c.id,
            name: c.name,
            displayName: c.displayName,
            age: c.age,
            online: true,
            languages: c.languages,
            photoAsset: c.photoAsset,
            availability: c.availability,
            pricing: pricing,
          ),
    ];
  }

  static String busyMessage(String name) =>
      '$name is busy on another call. Try again in a little while.';
}
