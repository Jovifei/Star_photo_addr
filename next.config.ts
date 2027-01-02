import type { NextConfig } from "next";

// HSTS is served here as the first layer (Next.js sets the response header and
// nginx passes it through). The nginx edge keeps its own line commented until
// the final host + certificate chain are confirmed for the release (repo
// convention). Once enabled clients will upgrade even plain-HTTP bookmarks.
const hsts = "Strict-Transport-Security";

// Content-Security-Policy for photo.joviluma.com.
//
// The app has no third-party scripts: all external fetches are server-side
// (Open-Meteo via /api/*, NOAA SWPC via /api/*, GIBS capabilities server-side);
// the browser only loads cross-origin *images* (map tiles) and same-origin
// fetch. Next.js production still emits a small inline bootstrap
// script/style for hydration, so 'unsafe-inline' is required for
// script-src/style-src. A nonce-based strict CSP (runtime header generation)
// is the follow-up hardening; it is not possible in a static next.config
// without breaking the SSR hydration bootstrap.
//
// img-src hosts (by actual usage in src/):
//   - https://gibs.earthdata.nasa.gov        satellite cloud/night-lights WMTS tiles
//   - https://tile.openstreetmap.org         default basemap tiles
//   - https://*.tianditu.gov.cn              Tianditu boundary/label WMTS (t{a-d}.tianditu.gov.cn)
//   - https://lpm.darkmap.cn                 VIIRS 2023 light-pollution WMTS reference
//   - data:                                  canvas/leaflet icon data-URIs
// connect-src keeps 'self' for the app's own /api/* (all external data source
// calls are proxied server-side).
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://gibs.earthdata.nasa.gov https://tile.openstreetmap.org https://*.tianditu.gov.cn https://lpm.darkmap.cn",
  // All data-source calls (Open-Meteo, NOAA SWPC, GIBS capabilities) are
  // proxied server-side through the app's own /api/* routes; the browser has
  // no direct cross-origin fetch, so connect-src stays 'self'.
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: hsts, value: "max-age=31536000; includeSubDomains" },
  { key: "Content-Security-Policy", value: csp },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(self)",
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: process.cwd(),
  turbopack: { root: process.cwd() },
  // Local diagnostics and deployment history are not runtime dependencies.
  outputFileTracingExcludes: { "/*": ["./reports/**/*", "./tmp/**/*"] },
  ...(process.env.STAR_BUILD_CPUS
    ? { experimental: { cpus: Number(process.env.STAR_BUILD_CPUS) } }
    : {}),
  poweredByHeader: false,
  compress: true,
  // Next 16 blocks cross-origin dev resources by default. Allow local loopback
  // so the dev server works whether opened via localhost or 127.0.0.1.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
