import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      "next/dist/compiled/buffer": "buffer",
      net: { browser: "./src/lib/emptyModule.js" },
    },
  },
};

export default nextConfig;
