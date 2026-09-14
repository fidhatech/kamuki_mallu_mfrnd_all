import 'dart:ui' as ui;

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';

import '../theme/app_colors.dart';

/// Renders a presigned S3 URL.
///
/// Presigned URLs are minutes-long by design and a fresh one is issued on
/// every read, so the URL itself is a terrible cache key — the same photo
/// would be re-downloaded on every screen. [cacheKey] (the stable `mediaId`)
/// is what the cache is keyed on instead; [evictAt] exists for chat
/// attachments, whose bytes the product promises to delete after 24 hours
/// even though a cached URL would happily keep working.
class RemoteImage extends StatelessWidget {
  const RemoteImage({
    super.key,
    required this.url,
    this.cacheKey,
    this.fit = BoxFit.cover,
    this.width,
    this.height,
    this.borderRadius,
    this.fallbackInitials,
    this.blurred = false,
    this.evictAt,
  });

  final String? url;
  final String? cacheKey;
  final BoxFit fit;
  final double? width;
  final double? height;
  final BorderRadius? borderRadius;

  /// Drawn instead of a broken box when there is no URL at all.
  final String? fallbackInitials;

  /// Used behind a lock: the teaser is shown, but never legibly.
  final bool blurred;

  final DateTime? evictAt;

  bool get _expired => evictAt != null && DateTime.now().isAfter(evictAt!);

  @override
  Widget build(BuildContext context) {
    final radius = borderRadius ?? BorderRadius.zero;
    final link = url;

    Widget child;
    if (link == null || link.isEmpty || _expired) {
      child = _Fallback(initials: fallbackInitials, expired: _expired);
    } else {
      child = CachedNetworkImage(
        imageUrl: link,
        cacheKey: cacheKey,
        fit: fit,
        width: width,
        height: height,
        fadeInDuration: const Duration(milliseconds: 180),
        placeholder: (_, __) => const _Shimmer(),
        errorWidget: (_, __, ___) =>
            _Fallback(initials: fallbackInitials, expired: false),
      );
    }

    if (blurred) {
      // A teaser behind a lock has to be visible enough to tempt and blurred
      // enough that it is not the content itself. The server already refuses
      // to hand over the real media, so this is presentation, not protection.
      child = ImageFiltered(
        imageFilter: ui.ImageFilter.blur(sigmaX: 18, sigmaY: 18),
        child: child,
      );
    }

    return ClipRRect(
      borderRadius: radius,
      child: SizedBox(width: width, height: height, child: child),
    );
  }
}

class _Shimmer extends StatelessWidget {
  const _Shimmer();

  @override
  Widget build(BuildContext context) => const ColoredBox(
        color: AppColors.field,
        child: Center(
          child: SizedBox(
            height: 18,
            width: 18,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color: AppColors.rose,
            ),
          ),
        ),
      );
}

class _Fallback extends StatelessWidget {
  const _Fallback({this.initials, this.expired = false});

  final String? initials;
  final bool expired;

  @override
  Widget build(BuildContext context) {
    if (expired) {
      return const ColoredBox(
        color: AppColors.field,
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.hourglass_disabled_rounded,
                  color: AppColors.textSecondary),
              SizedBox(height: 6),
              Text('Photo expired',
                  style: TextStyle(
                      fontSize: 12, color: AppColors.textSecondary)),
            ],
          ),
        ),
      );
    }
    return DecoratedBox(
      decoration: const BoxDecoration(gradient: AppColors.brandGradient),
      child: Center(
        child: Text(
          initials ?? '',
          style: const TextStyle(
            color: Colors.white,
            fontWeight: FontWeight.w800,
            fontSize: 22,
          ),
        ),
      ),
    );
  }
}
