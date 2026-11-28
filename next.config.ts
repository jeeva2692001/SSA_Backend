import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["typeorm", "pg", "bcryptjs"],
  experimental: {
    // Prevent multi-minute Turbopack cache compaction stalls in Next 16 dev mode on Windows
    turbopackFileSystemCacheForDev: false,
  },
  // Auto-reload to pick up updated Project and Client column definitions
};

export default nextConfig;
