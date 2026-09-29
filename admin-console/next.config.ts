import type { NextConfig } from "next";

// The console talks to the API only through its own /api path, which this proxies to the
// backend. That keeps the browser on one origin, so the backend's HttpOnly session cookie is a
// first-party cookie here (browsers increasingly drop cross-site ones) and no CORS is involved.
// NEXT_PUBLIC_API_BASE_URL is read when the dev/prod server starts; restart after changing it.
const API_TARGET = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3000").trim().replace(/\/+$/, "");

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_TARGET}/api/:path*` }];
  },
};

export default nextConfig;
