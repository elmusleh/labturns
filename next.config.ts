import type { NextConfig } from "next";

const buildDate = new Date().toLocaleDateString("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/Berlin",
});

// Every page in this app is per-user and request-time (bookings change every
// minute), so Cache Components is deliberately off: routes that read cookies
// render dynamically. See docs/DEVELOPMENT.md.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Load exceljs (and its unzipper dependency) with Node's require instead of bundling it:
  // unzipper 0.12 has an optional, lazily required S3 helper (@aws-sdk/client-s3) we never use.
  serverExternalPackages: ["exceljs"],
  env: {
    NEXT_PUBLIC_BUILD_DATE: buildDate,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
