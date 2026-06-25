import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Honour NEXT_DIST_DIR so the deploy script can build into a
  // sibling directory (.next-new) and atomically swap it into place,
  // avoiding the ~2-30s "Internal Server Error" window during a
  // rebuild on the running prod server. Default stays `.next` so
  // local `npm run dev` / `npm run build` behaves identically.
  // See deploy-frontend.sh on the droplet for the swap dance.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**.digitaloceanspaces.com" },
      { protocol: "https", hostname: "payroll.amigo.gg" },
    ],
  },
};

export default nextConfig;
