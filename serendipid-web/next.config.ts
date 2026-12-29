import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `next dev` only trusts "localhost" and refuses its scripts to any other
  // name, which leaves http://127.0.0.1:3000 with buttons that do nothing.
  allowedDevOrigins: ["127.0.0.1"],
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
