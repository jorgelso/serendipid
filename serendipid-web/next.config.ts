import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The page was called Ideas until the Creativity section needed the word.
  redirects: async () => [{ source: "/ideas", destination: "/topics", permanent: false }],
  experimental: {
    // src/proxy.ts (the WEB_PASSWORD check) runs on every route, and Next
    // buffers request bodies for it — truncating them at 10MB by default.
    // That silently cut off large Instagram export JSONs on /admin and
    // manual video uploads. Matches the backend's own ceiling,
    // MAX_UPLOAD_BYTES in backend/core/manual_media.py.
    proxyClientMaxBodySize: "500mb",
  },
};

export default nextConfig;
