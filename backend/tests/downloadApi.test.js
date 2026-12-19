import { describe, it, expect, beforeEach, afterAll } from "@jest/globals";
import request from "supertest";
import { createApp } from "../src/app.js";

// GET /download is the URL behind every ad's "Download" button. A wrong answer here is
// silent lost installs, so every device shape the ads will meet is pinned down.
const UA = {
  instagramAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 Instagram 312.0.0.32.112 Android",
  facebookAndroid:
    "Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230805.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/439.0.0.29.120;]",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
  cubotAndroid:
    "Mozilla/5.0 (Linux; Android 9; CUBOT X19) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36",
  instagramIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 307.0.2.26.108 (iPhone15,2; iOS 17_1; en_IN)",
  facebookIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/437.0.0.36.106;FBBV/553134316;FBDV/iPhone14,5]",
  ipadLegacy:
    "Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1",
  ipadOsDesktopMode:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  windowsPhone:
    "Mozilla/5.0 (Mobile; Windows Phone 8.1; Android 4.0; ARM; Trident/7.0; Touch; rv:11.0; IEMobile/11.0; NOKIA; Lumia 635) like iPhone OS 7_0_3 Mac OS X AppleWebKit/537 (KHTML, like Gecko) Mobile Safari/537",
  desktopChrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  metaCrawler: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
};

const ENV_KEYS = ["ANDROID_PACKAGE_NAME", "IOS_APP_STORE_ID", "HOST_ANDROID_PACKAGE_NAME", "HOST_IOS_APP_STORE_ID"];
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

describe("GET /download", () => {
  const app = createApp();
  const get = (path, ua) => {
    const r = request(app).get(path);
    return ua === undefined ? r : r.set("User-Agent", ua);
  };

  beforeEach(() => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.IOS_APP_STORE_ID = "6741234567";
  });
  afterAll(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it.each(["instagramAndroid", "facebookAndroid", "chromeAndroid", "cubotAndroid"])(
    "sends %s to the Play Store listing",
    async (key) => {
      const res = await get("/download", UA[key]);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe("https://play.google.com/store/apps/details?id=mallu.frnd.com");
    }
  );

  it.each(["instagramIos", "facebookIos", "ipadLegacy"])("sends %s to the App Store listing", async (key) => {
    const res = await get("/download", UA[key]);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://apps.apple.com/app/id6741234567");
  });

  it("never lets a cache share one device's answer with another", async () => {
    const res = await get("/download", UA.chromeAndroid);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers.vary).toMatch(/User-Agent/i);
  });

  it("forwards campaign params into the Play referrer and the App Store campaign token", async () => {
    const qs = "?utm_source=instagram&utm_medium=paid&utm_campaign=diwali+launch&fbclid=abc";
    const android = new URL((await get(`/download${qs}`, UA.instagramAndroid)).headers.location);
    expect(android.searchParams.get("id")).toBe("mallu.frnd.com");
    const referrer = new URLSearchParams(android.searchParams.get("referrer"));
    expect(Object.fromEntries(referrer)).toEqual({
      utm_source: "instagram",
      utm_medium: "paid",
      utm_campaign: "diwali launch",
    });

    const ios = new URL((await get(`/download${qs}`, UA.instagramIos)).headers.location);
    expect(ios.searchParams.get("ct")).toBe("diwali launch");
  });

  it("caps, de-duplicates and ignores junk query params", async () => {
    const long = "x".repeat(500);
    const res = await get(`/download?utm_source=a&utm_source=b&utm_term=${long}&utm_medium=%20%20`, UA.chromeAndroid);
    const referrer = new URLSearchParams(new URL(res.headers.location).searchParams.get("referrer"));
    expect(referrer.get("utm_source")).toBe("a");
    expect(referrer.get("utm_term")).toHaveLength(100);
    expect(referrer.has("utm_medium")).toBe(false);
  });

  it("cannot be turned into an open redirect", async () => {
    const res = await get("/download?url=https://evil.example&redirect=https://evil.example&id=evil", UA.chromeAndroid);
    expect(res.headers.location).toBe("https://play.google.com/store/apps/details?id=mallu.frnd.com");
  });

  it("routes /download/host to the creator app", async () => {
    process.env.HOST_IOS_APP_STORE_ID = "6749876543";
    expect((await get("/download/host", UA.chromeAndroid)).headers.location).toBe(
      "https://play.google.com/store/apps/details?id=com.mfrnd.host"
    );
    expect((await get("/download/host", UA.instagramIos)).headers.location).toBe(
      "https://apps.apple.com/app/id6749876543"
    );
  });

  it("tolerates a trailing slash and any casing of the path", async () => {
    expect((await get("/download/", UA.chromeAndroid)).status).toBe(302);
    expect((await get("/Download/HOST/", UA.chromeAndroid)).headers.location).toContain("com.mfrnd.host");
    expect((await get("/DOWNLOAD", UA.chromeAndroid)).status).toBe(302);
  });

  it("404s an unknown app instead of guessing", async () => {
    for (const path of ["/download/nope", "/download/__proto__", "/download/constructor"]) {
      expect((await get(path, UA.chromeAndroid)).status).toBe(404);
    }
  });

  it("answers HEAD the same way as GET", async () => {
    const res = await request(app).head("/download").set("User-Agent", UA.instagramIos);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://apps.apple.com/app/id6741234567");
  });

  it.each(["metaCrawler", "desktopChrome", "windowsPhone"])(
    "gives %s a 200 landing page with both store buttons",
    async (key) => {
      const res = await get("/download", UA[key]);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toMatch(/text\/html/);
      expect(res.text).toContain("https://apps.apple.com/app/id6741234567");
      expect(res.text).toContain("https://play.google.com/store/apps/details?id=mallu.frnd.com");
      expect(res.text).toContain('name="robots" content="noindex"');
    }
  );

  it("gives a request with no user agent the landing page", async () => {
    const res = await request(app).get("/download").set("User-Agent", "");
    expect(res.status).toBe(200);
  });

  it("hops an iPad in desktop mode to the App Store from the page, but not for crawlers", async () => {
    const page = (await get("/download", UA.ipadOsDesktopMode)).text;
    expect(page).toContain("navigator.maxTouchPoints");
    expect(page).toContain('location.replace("https://apps.apple.com/app/id6741234567")');
    expect((await get("/download", UA.metaCrawler)).text).not.toContain("location.replace");
  });

  it("shows an iPhone the landing page, not a dead link, while the App Store id is unset", async () => {
    delete process.env.IOS_APP_STORE_ID;
    const res = await get("/download", UA.instagramIos);
    expect(res.status).toBe(200);
    expect(res.text).not.toContain("apps.apple.com");
    expect(res.text).toContain("https://play.google.com/store/apps/details?id=mallu.frnd.com");
    expect(res.text).not.toContain("location.replace");
  });

  it("ignores a malformed store config rather than redirecting to it", async () => {
    process.env.IOS_APP_STORE_ID = "id674<script>";
    process.env.ANDROID_PACKAGE_NAME = "mallu.frnd.com&x=<b>";
    for (const ua of [UA.instagramIos, UA.instagramAndroid]) {
      const res = await get("/download", ua);
      expect(res.status).toBe(200);
      expect(res.text).toContain("isn't available on this device");
      expect(res.text).not.toContain("<script>");
    }
  });

  it("accepts an App Store id with stray whitespace", async () => {
    process.env.IOS_APP_STORE_ID = " 6741234567 ";
    expect((await get("/download", UA.instagramIos)).headers.location).toBe("https://apps.apple.com/app/id6741234567");
  });

  it("escapes campaign values on the landing page", async () => {
    const res = await get('/download?utm_campaign="><img src=x onerror=alert(1)>', UA.desktopChrome);
    expect(res.text).not.toContain("<img");
    expect(res.text).not.toMatch(/"><img/);
  });
});
