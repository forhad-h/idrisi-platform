import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Type-only imports from the API (AppRouter) and shared wire types; no
  // runtime code from workspace packages reaches the browser bundle.
  typescript: { tsconfigPath: "tsconfig.json" },
};

export default nextConfig;
