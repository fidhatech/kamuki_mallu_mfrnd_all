import '../../../core/constants/auth_constants.dart';

/// A `user` finishes at the photo (3 steps); a `service_provider` goes on to
/// confirm pricing and availability (5) — the one place that count is decided,
/// so every step screen agrees on the same total.
int onboardingStepCountForRole(String role) =>
    role == AuthConstants.roleServiceProvider ? 5 : 3;
