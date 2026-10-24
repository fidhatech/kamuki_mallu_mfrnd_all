// Store redirection for the ad "Download" link (GET /download, /download/host).
//
// One URL goes into every Meta/Instagram ad; this decides, per tap, where the phone
// should land. Android goes to the Play Store listing and iOS to the App Store listing —
// both store apps show "Open" instead of "Install" when the app is already there, which
// is how an installed user ends up in the app. Anything else (desktop, Meta's ad-review
// crawler, a platform whose store isn't configured) gets a small landing page with the
// store buttons, never an error and never a dead redirect.
//
// The target is built only from server config — nothing in the request can choose where
// the browser is sent, so the route can't be used as an open redirect.

// Package names are the applicationIds in frontend/ and femaleapp/ build.gradle. The App
// Store ids are numeric (the "id123..." in an apps.apple.com link) and have no default:
// until one is set, iOS visitors get the landing page instead of a broken store link.
const APPS = {
  member: {
    name: "MalluFriend",
    androidPackage: () => process.env.ANDROID_PACKAGE_NAME || "mallu.frnd.com",
    iosAppId: () => process.env.IOS_APP_STORE_ID,
  },
  host: {
    name: "M FRND HOST",
    androidPackage: () => process.env.HOST_ANDROID_PACKAGE_NAME || "com.mfrnd.host",
    iosAppId: () => process.env.HOST_IOS_APP_STORE_ID,
  },
};

const ANDROID_PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const IOS_APP_ID_RE = /^\d{6,12}$/;

// Campaign parameters forwarded into the store so installs can be attributed. A fixed
// allowlist with a length cap: an ad URL is public, and the Play referrer is length-limited.
const CAMPAIGN_PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
const MAX_PARAM_LENGTH = 100;

// Crawlers that fetch the ad URL (Meta checks it at ad review and for link previews) must
// get a 200 page, not a hop into a store. Named crawlers only: a generic /bot/ would also
// match real phones (the CUBOT Android brand).
const BOT_RE = /facebookexternalhit|facebot|facebookcatalog|meta-externalagent|twitterbot|slackbot|whatsapp|telegrambot|linkedinbot|discordbot|googlebot|bingbot|applebot/i;

export const resolveApp = (key) => (Object.hasOwn(APPS, key) ? key : null);

/** Which store this user agent belongs to: "android", "ios", "bot" or "other". */
export const detectPlatform = (userAgent = "") => {
  const ua = String(userAgent);
  if (!ua) return "other";
  if (BOT_RE.test(ua)) return "bot";
  // Windows Phone UAs also claim "Android" and "iPhone"; they have neither store.
  if (/windows phone|iemobile/i.test(ua)) return "other";
  if (/android/i.test(ua)) return "android";
  // iPadOS 13+ Safari reports a Mac user agent; the landing page catches that in JS.
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  return "other";
};

const pickCampaign = (query = {}) => {
  const out = {};
  for (const key of CAMPAIGN_PARAMS) {
    let value = query[key];
    if (Array.isArray(value)) value = value[0];
    if (typeof value !== "string") continue;
    value = value.trim().slice(0, MAX_PARAM_LENGTH);
    if (value) out[key] = value;
  }
  return out;
};

const playStoreUrl = (pkg, campaign) => {
  const url = new URL("https://play.google.com/store/apps/details");
  url.searchParams.set("id", pkg);
  // Play hands this string to the app via the Install Referrer API.
  const referrer = new URLSearchParams(campaign).toString();
  if (referrer) url.searchParams.set("referrer", referrer);
  return url.toString();
};

const appStoreUrl = (appId, campaign) => {
  const url = new URL(`https://apps.apple.com/app/id${appId}`);
  // App Store Connect's campaign token; shows up under App Analytics → Sources.
  if (campaign.utm_campaign) url.searchParams.set("ct", campaign.utm_campaign);
  return url.toString();
};

/** Both store links for an app, each null when it isn't configured (or misconfigured). */
export const storeLinks = (appKey, query = {}) => {
  const app = APPS[appKey];
  const campaign = pickCampaign(query);
  const pkg = app.androidPackage();
  const iosId = app.iosAppId();
  return {
    name: app.name,
    android: pkg && ANDROID_PACKAGE_RE.test(pkg) ? playStoreUrl(pkg, campaign) : null,
    ios: iosId && IOS_APP_ID_RE.test(String(iosId).trim()) ? appStoreUrl(String(iosId).trim(), campaign) : null,
  };
};

/**
 * Where to send this visitor: `{ redirect }` for a phone whose store is configured,
 * otherwise `{ page }` with the links the landing page should offer.
 */
export const resolveDownload = ({ appKey, userAgent, query }) => {
  const links = storeLinks(appKey, query);
  const platform = detectPlatform(userAgent);
  if (platform === "android" && links.android) return { redirect: links.android };
  if (platform === "ios" && links.ios) return { redirect: links.ios };
  return { page: { ...links, platform } };
};

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The fallback landing page: store buttons, plus the iPadOS hop the server can't see. */
export const renderLandingPage = ({ name, android, ios, platform }) => {
  const buttons = [
    ios && `<a class="btn" href="${escapeHtml(ios)}">Download on the App Store</a>`,
    android && `<a class="btn" href="${escapeHtml(android)}">Get it on Google Play</a>`,
  ].filter(Boolean);
  const body = buttons.length
    ? buttons.join("\n")
    : `<p class="muted">The app isn't available on this device yet.</p>`;
  // JSON in a <script>: escape "<" so a value can never close the tag.
  const iosJson = JSON.stringify(ios).replace(/</g, "\\u003c");
  const hop =
    ios && platform !== "bot"
      ? `<script>
  (function () {
    var isIpad = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
    if (isIpad) location.replace(${iosJson});
  })();
</script>`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Download ${escapeHtml(name)}</title>
<meta property="og:title" content="Download ${escapeHtml(name)}">
<style>
  :root { --bg:#fff; --fg:#1d1d1f; --muted:#5f6368; --accent:#c2185b; }
  @media (prefers-color-scheme: dark) { :root { --bg:#121214; --fg:#ececf1; --muted:#a1a1aa; --accent:#f06292; } }
  body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  main { max-width:420px; margin:0 auto; padding:72px 16px; text-align:center; }
  h1 { font-size:1.6rem; margin:0 0 24px; }
  .btn { display:block; margin:12px 0; padding:14px 16px; border-radius:12px; background:var(--accent); color:#fff; text-decoration:none; font-weight:600; }
  .muted { color:var(--muted); }
</style>
</head>
<body>
<main>
<h1>Get ${escapeHtml(name)}</h1>
${body}
</main>
${hop}
</body>
</html>`;
};
