import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Films of past versions carry a fingerprint in their name, so browsers can keep them for good.
  async headers() {
    return [
      {
        source: "/media/versions/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },};

export default nextConfig;
