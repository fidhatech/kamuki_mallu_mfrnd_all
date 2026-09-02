process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-do-not-use-in-production";
process.env.RING_TIMEOUT_MS = "200";
process.env.BILLING_TICK_MS = "200";

// OTP: msg91 is always mocked at the module boundary, but the SMS channel checks these two
// vars to decide whether it is enabled, so they must be present.
process.env.MSG91_AUTH_KEY = "test-auth-key";
process.env.MSG91_SMS_TEMPLATE_ID = "test-template-id";
process.env.MSG91_WHATSAPP_TEMPLATE_NAME = "test_wa_template";
process.env.MSG91_WHATSAPP_NUMBER = "919999999999";
