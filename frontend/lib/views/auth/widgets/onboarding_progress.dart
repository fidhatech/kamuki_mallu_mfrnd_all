import '../../../core/constants/auth_constants.dart';

/// A `user` finishes at the photo (3 steps); a `service_provider` goes on to
/// set availability (4) — prices are set by the platform, not the creator.
/// The one place that count is decided, so every step screen agrees.
int onboardingStepCountForRole(String role) =>
    role == AuthConstants.roleServiceProvider ? 4 : 3;
