import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Past versions run sandboxed, which makes them another origin to this site. Let them
  // load their own scripts and models.
  async headers() {
    return [{ source: "/versions/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] }];
  },
};

export default nextConfig;
