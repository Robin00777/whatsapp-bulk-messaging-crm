import type { NextConfig } from "next";

// Read at BUILD time: after changing BACKEND_URL on Vercel you must redeploy.
const backend = (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/+$/, "");

if (process.env.VERCEL && (!process.env.BACKEND_URL || /localhost|127\.0\.0\.1/.test(backend))) {
  throw new Error(
    "BACKEND_URL is not set. In Vercel: Project Settings → Environment Variables → " +
      "BACKEND_URL = https://<your-backend-project>.vercel.app, then redeploy.",
  );
}

const nextConfig: NextConfig = {
  output: process.env.VERCEL ? undefined : "standalone",
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};

export default nextConfig;
