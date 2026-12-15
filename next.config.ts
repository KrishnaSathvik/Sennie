import type { NextConfig } from "next";

// Which AI this is, so that a test can refuse to talk to the one that costs money. Never sent in production.
const ai = process.env.NODE_ENV === "production" ? [] : [{ key: "x-lilt-ai", value: `${process.env.OPENAI_BASE_URL} ${process.env.CONTEXT_DEV_BASE_URL}` }];

const nextConfig: NextConfig = {
  // The app for the tests runs beside the real one, so it needs a folder of its own.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  reactStrictMode: true,
  devIndicators: false,
  // While developing, what was built once stays built. Otherwise a quiet minute makes the next tap wait for it again.
  onDemandEntries: { maxInactiveAge: 60 * 60 * 1000, pagesBufferLength: 60 },
  allowedDevOrigins: ["127.0.0.1"],
  // A page Sennie wrote runs in a sealed frame. This also stops that frame from going anywhere else.
  headers: async () => [{ source: "/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-src 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'" }, ...ai] }],
};

export default nextConfig;
