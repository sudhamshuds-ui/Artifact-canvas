import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Past versions never change and their file names carry a fingerprint, so browsers can
  // keep them for good.
  async headers() {
    return [
      {
        source: "/versions/:piece/:kind(assets|models)/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },};

export default nextConfig;
