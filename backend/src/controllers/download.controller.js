import { resolveApp, resolveDownload, renderLandingPage } from "../services/appLinkService.js";

export const downloadController = (req, res) => {
  const appKey = resolveApp((req.params.app ?? "member").toLowerCase());
  if (!appKey) {
    res.status(404).type("text/plain").send("Not found");
    return;
  }

  // The answer depends on the device, so no shared cache (a CDN, Meta's link cache) may
  // hand one phone's store redirect to another.
  res.set("Cache-Control", "no-store");
  res.set("Vary", "User-Agent");

  const result = resolveDownload({ appKey, userAgent: req.get("user-agent"), query: req.query });
  if (result.redirect) {
    res.redirect(302, result.redirect);
    return;
  }
  res.status(200).type("html").send(renderLandingPage(result.page));
};
