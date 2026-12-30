import 'dart:io' show Platform;

import 'package:flutter/foundation.dart';
import 'package:flutter_meta_appads_sdk/flutter_meta_appads_sdk.dart';

/// Meta (Facebook) App Events: install and registration attribution for Meta
/// ad campaigns. Android only — the Meta App is configured for the Play build
/// alone, and iOS has no `FacebookAppID` in its Info.plist, so every method is
/// a no-op there.
///
/// Two things let Meta match a signup to the person who tapped the ad:
///
///  * [identify] — advanced matching. The account id (as external id), phone,
///    email, name, gender and date of birth go to the SDK, which SHA-256
///    hashes them on device before anything leaves the phone.
///  * [logCompletedRegistration] — the standard `CompleteRegistration` event
///    Meta reports and optimises registrations on. A custom event name is not
///    counted as a registration.
///
/// Nothing here throws: a Meta failure must never break launch or sign-in.
class MetaAppEventsService {
  MetaAppEventsService._();

  static final FlutterMetaAppAdsSdk _sdk = FlutterMetaAppAdsSdk();
  static bool _initialized = false;

  /// Same assumption as `AuthConstants.defaultDialCode`: a bare 10-digit
  /// number is Indian.
  static const String _defaultCountryDialCode = '91';
  static const String _defaultCountry = 'in';

  static bool get _supported => !kIsWeb && Platform.isAndroid;

  static Future<void> init() async {
    if (_initialized || !_supported) return;
    try {
      await _sdk.initSdk(enableLogging: kDebugMode);
      await _sdk.setAutoLogAppEventsEnabled(isEnabled: true);
      await _sdk.setAdvertiserIDCollectionEnabled(isEnabled: true);
      _initialized = true;
      debugPrint('Meta App Events SDK initialized');
    } catch (e) {
      debugPrint('Meta App Events SDK init failed: $e');
    }
  }

  static Future<void> logAppOpened() async {
    if (!_initialized) return;
    try {
      await _sdk.logEvents(
        FBLogEventCommand(
          eventName: 'mallu_frnd_app_opened',
          eventParameters: {'source': 'startup'},
        ),
      );
    } catch (e) {
      debugPrint('Meta app-opened event failed: $e');
    }
  }

  /// Advanced matching. Every field is optional; send whatever is known. The
  /// SDK hashes the values itself, so they are passed normalised but clear.
  static Future<void> identify({
    String? userId,
    String? phone,
    String? email,
    String? name,
    String? gender,
    String? dateOfBirth,
  }) async {
    if (!_initialized) return;
    final fields = <FBUserDataType, String>{};

    final id = userId?.trim();
    if (id != null && id.isNotEmpty) fields[FBUserDataType.externalId] = id;

    final normalizedPhone = _normalizePhone(phone);
    if (normalizedPhone != null) {
      fields[FBUserDataType.phone] = normalizedPhone;
      fields[FBUserDataType.country] = _defaultCountry;
    }

    final normalizedEmail = email?.trim().toLowerCase();
    if (normalizedEmail != null && normalizedEmail.contains('@')) {
      fields[FBUserDataType.email] = normalizedEmail;
    }

    final parts = (name ?? '').trim().toLowerCase().split(RegExp(r'\s+'));
    if (parts.first.isNotEmpty) {
      fields[FBUserDataType.firstName] = parts.first;
      if (parts.length > 1) fields[FBUserDataType.lastName] = parts.last;
    }

    final normalizedGender = _normalizeGender(gender);
    if (normalizedGender != null) {
      fields[FBUserDataType.gender] = normalizedGender;
    }

    final normalizedDob = _normalizeDob(dateOfBirth);
    if (normalizedDob != null) {
      fields[FBUserDataType.dateOfBirth] = normalizedDob;
    }

    if (fields.isEmpty) return;
    try {
      for (final entry in fields.entries) {
        await _sdk.setUserData(
          FBSetUserDataCommand(type: entry.key, value: entry.value),
        );
      }
      debugPrint(
        'Meta user identified (${fields.keys.map((k) => k.name).join(', ')})',
      );
    } catch (e) {
      debugPrint('Meta set user data failed: $e');
    }
  }

  /// The standard `CompleteRegistration` event. Logged once, when the account
  /// is actually created — never on a sign-in to an existing account.
  static Future<void> logCompletedRegistration({
    required String method,
    required String role,
  }) async {
    if (!_initialized) return;
    try {
      await _sdk.logStandardEvent(
        FBLogStandardEventCommand(
          event: FBStandardEvent.completedRegistration,
          parameters: {
            FBStandardParameter.parameterNameRegistrationMethod: method,
            FBStandardParameter.parameterNameContentType: role,
            FBStandardParameter.parameterNameSuccess: '1',
          },
        ),
      );
      debugPrint('Meta CompleteRegistration logged (method=$method, role=$role)');
    } catch (e) {
      debugPrint('Meta registration event failed: $e');
    }
  }

  /// Digits only, with the country code: what Meta expects before hashing.
  static String? _normalizePhone(String? phone) {
    if (phone == null) return null;
    var digits = phone.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return null;
    if (digits.startsWith('00')) digits = digits.substring(2);
    if (digits.length == 11 && digits.startsWith('0')) {
      digits = digits.substring(1);
    }
    if (digits.length == 10) digits = '$_defaultCountryDialCode$digits';
    return digits;
  }

  static String? _normalizeGender(String? gender) {
    final g = gender?.trim().toLowerCase() ?? '';
    if (g.startsWith('m')) return 'm';
    if (g.startsWith('f')) return 'f';
    return null;
  }

  /// `YYYY-MM-DD` (or a full ISO timestamp) to Meta's `yyyyMMdd`.
  static String? _normalizeDob(String? dob) {
    if (dob == null || dob.length < 10) return null;
    final digits = dob.substring(0, 10).replaceAll(RegExp(r'\D'), '');
    return digits.length == 8 ? digits : null;
  }
}
