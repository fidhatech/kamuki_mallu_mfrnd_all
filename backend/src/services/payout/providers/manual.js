// The safe default — no external call, no real money moves through this file. `manual` fills
// the role "test mode" plays for topups: there is no RazorpayX sandbox for Fund Account
// Validation, so this is the only way payouts work before a RazorpayX account is approved.

export const name = "manual";

export const isConfigured = () => true;

export const validateFundAccount = async () => ({ verified: true });

// Deliberately no sendPayout/fetchPayout/parseWebhook exports — payoutService branches on
// provider === "manual" before ever calling into the provider seam for sending, because a
// manual payout has no provider-side call to make at all (see payoutService.send).
