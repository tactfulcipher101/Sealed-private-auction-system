import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cross-origin isolation, so proving can use more than one core.
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
    ] }];
  },
  turbopack: {
    resolveAlias: {
      "next/dist/compiled/buffer": "buffer",
      net: { browser: "./src/lib/emptyModule.js" },
    },
  },
};

export default nextConfig;
