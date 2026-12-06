import 'content_model.dart';

/// The result of buying a `paid` post, flattened for the UI.
///
/// [charged] separates `201` ("bought just now") from `200` ("already
/// unlocked, nothing taken") so a receipt is shown only for a real purchase —
/// which matters because the endpoint is idempotent and a user retrying after
/// a dropped response would otherwise be told they paid twice.
class UnlockOutcome {
  const UnlockOutcome({
    this.post,
    this.charged = false,
    this.error,
    this.statusCode,
  });

  /// The post in full when the unlock succeeded — no second request needed.
  final ContentPost? post;

  final bool charged;
  final String? error;
  final int? statusCode;

  bool get ok => error == null;

  /// `402` is used **only** for money in this API, so the top-up CTA can be
  /// routed on the status code alone.
  bool get needsCredits => statusCode == 402;

  /// `409` means the post is not sold individually — a stale screen. Refetch.
  bool get notForSale => statusCode == 409;
}
