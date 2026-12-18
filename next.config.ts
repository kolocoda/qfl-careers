import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  outputFileTracingIncludes: {
    "/api/v1/pro-admin/aegis/reports": ["./public/brand/lockup-white.png"],
    "/**": ["./drizzle/**/*", "./src/lib/security/pdf-sandbox-worker.mjs"],
  },
  images: {
    unoptimized: true,
  },
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  devIndicators: false,
};

export default nextConfig;
