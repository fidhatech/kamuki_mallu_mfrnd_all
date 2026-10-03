import 'dart:async';

import 'package:razorpay_flutter/razorpay_flutter.dart';

/// What came back from a Razorpay Checkout attempt. Kept deliberately dumb — this class
/// never decides whether a payment is "real"; that is the backend's job (verify/webhook).
/// This only reports what the SDK told us, so the caller can hand it off for verification.
class RazorpayCheckoutResult {
  const RazorpayCheckoutResult.success({
    required this.paymentId,
    required this.orderId,
    required this.signature,
  })  : success = true,
        errorMessage = null;

  const RazorpayCheckoutResult.failure(this.errorMessage)
      : success = false,
        paymentId = null,
        orderId = null,
        signature = null;

  final bool success;
  final String? paymentId;
  final String? orderId;
  final String? signature;
  final String? errorMessage;
}

/// Thin wrapper around the `razorpay_flutter` plugin's event-callback API, adapted into a
/// single awaitable [open] call — the rest of the app should never touch the `Razorpay`
/// type directly. One instance is used per checkout attempt and torn down immediately
/// after, so a leftover listener from a previous purchase can never fire into a new one.
class RazorpayCheckoutService {
  Razorpay? _active;

  Future<RazorpayCheckoutResult> open({
    required String keyId,
    required String providerOrderId,
    required int amountMinor,
    required String currency,
    required String name,
    String? description,
    String? contact,
    String? email,
  }) {
    final completer = Completer<RazorpayCheckoutResult>();
    final razorpay = Razorpay();
    _active = razorpay;

    void finish(RazorpayCheckoutResult result) {
      if (!completer.isCompleted) completer.complete(result);
      razorpay.clear();
      if (identical(_active, razorpay)) _active = null;
    }

    razorpay.on(Razorpay.EVENT_PAYMENT_SUCCESS, (PaymentSuccessResponse r) {
      final paymentId = r.paymentId;
      final signature = r.signature;
      if (paymentId == null || paymentId.isEmpty || signature == null || signature.isEmpty) {
        // The SDK is only ever supposed to fire this event with both present. Treating a
        // malformed success as a failure is safer than handing an incomplete result
        // upstream and having verification silently no-op on empty strings.
        finish(const RazorpayCheckoutResult.failure(
          'Payment completed but the confirmation was incomplete. Please check your wallet '
          'balance shortly, or contact support if coins do not appear.',
        ));
        return;
      }
      finish(RazorpayCheckoutResult.success(
        paymentId: paymentId,
        orderId: r.orderId ?? providerOrderId,
        signature: signature,
      ));
    });

    razorpay.on(Razorpay.EVENT_PAYMENT_ERROR, (PaymentFailureResponse r) {
      // Covers both a real decline AND the user dismissing the sheet (Razorpay reports a
      // cancel as an error with its own code) — either way there is nothing to verify.
      finish(RazorpayCheckoutResult.failure(
        (r.message == null || r.message!.isEmpty) ? 'Payment was not completed.' : r.message,
      ));
    });

    razorpay.on(Razorpay.EVENT_EXTERNAL_WALLET, (ExternalWalletResponse r) {
      // A wallet outside Razorpay's own flow (e.g. a UPI app it merely launched) was
      // selected. Razorpay itself reports neither success nor failure for this path, so
      // treat it like a cancel rather than leaving the screen hanging indefinitely — the
      // user can retry, and any credits still land via the webhook if the payment did
      // in fact go through on that app's side.
      finish(RazorpayCheckoutResult.failure(
        'Completed in ${r.walletName ?? 'an external app'} — check back in a moment, or retry '
        'if nothing arrives.',
      ));
    });

    try {
      razorpay.open({
        'key': keyId,
        'amount': amountMinor,
        'currency': currency,
        'order_id': providerOrderId,
        'name': name,
        if (description != null) 'description': description,
        'prefill': {
          if (contact != null && contact.isNotEmpty) 'contact': contact,
          if (email != null && email.isNotEmpty) 'email': email,
        },
      });
    } catch (_) {
      finish(const RazorpayCheckoutResult.failure('Could not open the payment screen.'));
    }

    return completer.future;
  }

  /// Aborts an in-flight checkout's listeners without resolving the result — used only when
  /// the controller holding this service is disposed mid-payment (e.g. the user backs out
  /// of the app entirely). The Future from [open] is simply left unresolved, matching
  /// Timer-based cleanup elsewhere in this codebase (see TopupController.onClose).
  void dispose() {
    _active?.clear();
    _active = null;
  }
}
