import { fileURLToPath } from "node:url";
/** @type {import('next').NextConfig} */
const config = {
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
  ...(process.env.DOCKER_BUILD ? { output: "standalone" } : {}),
  ...(process.env.CODEX_PREVIEW_HOST
    ? { allowedDevOrigins: [process.env.CODEX_PREVIEW_HOST] }
    : {}),
  // Optional, server-only emergency release. No source data in Git or public/.
  outputFileTracingExcludes: { "/*": ["./sop-packs/*/assets/**/*"] },
  outputFileTracingIncludes: {
    "/api/flows/*": ["./recovery-data/release.json", "./sop-packs/images/*.webp"],
    "/api/support": ["./recovery-data/release.json"],
    "/api/support/media/*": [
      "./recovery-data/release.json",
      "./recovery-data/images/*",
    ],
  },
  // Keep guide images on the access-controlled route, including after withdrawal.
  images: { unoptimized: true, localPatterns: [] },
  poweredByHeader: false,
  devIndicators: false,
  serverExternalPackages: ["postgres"],
  async headers() {
    const policy = (images = "") => ({
      key: "Content-Security-Policy",
      value: `base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob:${images}; worker-src 'self' blob:; font-src 'self' data:`,
    });
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          policy(),
        ],
      },
      // Only the signed-in reference reader uses the official Help Center CDNs.
      {
        source: "/admin",
        headers: [
          policy(
            " https://doc-cdn.unitree.com https://oss-global-cdn.unitree.com",
          ),
        ],
      },
    ];
  },
};
export default config;
