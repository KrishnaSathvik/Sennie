import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  // A page Lilt wrote runs in a sealed frame. This also stops that frame from going anywhere else.
  headers: async () => [{ source: "/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-src 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'" }] }],
};

export default nextConfig;
