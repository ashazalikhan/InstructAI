import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Used by the call relay. It breaks when it is bundled.
  serverExternalPackages: ['ws'],
  allowedDevOrigins: ['obtained-cookies-replies-grocery.trycloudflare.com']
};

export default nextConfig;