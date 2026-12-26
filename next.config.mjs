/**
 * Lagaam (CMSV6) video origins for the CSP: the manager live view plays HLS from the stream server
 * (HTTPS port 16604, fetched by hls.js and played from a blob:).
 */
const lagaamHost = (() => {
  try {
    return process.env.CMSV6_BASE_URL ? new URL(process.env.CMSV6_BASE_URL).hostname : "fleet.lagaam.in";
  } catch {
    return "fleet.lagaam.in";
  }
})();
const lagaamHls = `https://${lagaamHost}:16604`;

/**
 * Map tiles (MapLibre GL JS, src/lib/maps/maplibre.ts): OpenFreeMap serves the style, vector tiles, glyphs and
 * sprites from tiles.openfreemap.org. A different style host set in NEXT_PUBLIC_MAP_STYLE_URL /
 * NEXT_PUBLIC_MAP_STYLE_DARK_URL is added too (its tile hosts must then be on the same origin).
 */
const mapHosts = (() => {
  const hosts = new Set(["https://tiles.openfreemap.org"]);
  for (const v of [process.env.NEXT_PUBLIC_MAP_STYLE_URL, process.env.NEXT_PUBLIC_MAP_STYLE_DARK_URL]) {
    try {
      if (v && v.startsWith("https://")) hosts.add(new URL(v).origin);
    } catch {}
  }
  return Array.from(hosts).join(" ");
})();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // src/instrumentation.ts installs the error inbox capture (Next 14 needs this flag).
  experimental: {
    instrumentationHook: true,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'i.pinimg.com',
      },
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
  webpack: (config) => {
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      path: false,
      crypto: false,
    };
    return config;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // ── DNS & Transport Security ────────────────────────────────
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },

          // ── Clickjacking & MIME Protection ──────────────────────────
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },

          // ── Referrer & Permissions Policy ───────────────────────────
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(), geolocation=(self), payment=(), serial=(self)",
          },

          // ── Cross-Origin Isolation (Cloudflare Security Audit) ──────
          {
            key: "X-Permitted-Cross-Domain-Policies",
            value: "none",
          },
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin-allow-popups",
          },
          {
            key: "Cross-Origin-Resource-Policy",
            value: "cross-origin",
          },

          // ── Content Security Policy ─────────────────────────────────
          // Restricts which resources can be loaded, preventing XSS attacks
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline' blob: https://accounts.google.com https://apis.google.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://translate.google.com https://translate.googleapis.com https://cdn.jsdelivr.net",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://translate.googleapis.com https://www.gstatic.com",
              `img-src 'self' data: blob: https: http: ${mapHosts} https://*.googleapis.com https://*.gstatic.com https://*.google.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.openstreetmap.org https://translate.googleapis.com https://www.gstatic.com`,
              "font-src 'self' https://fonts.gstatic.com",
              `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://accounts.google.com https://oauth2.googleapis.com https://*.googleapis.com https://*.google.com https://*.gstatic.com ${mapHosts} https://translate.googleapis.com https://*.vercel.app https://*.upstash.io https://www.google.com/recaptcha/ https://cdn.jsdelivr.net ${lagaamHls}`,
              // Guide videos ("How the portal works"): GUIDE_VIDEO_HOST in src/lib/guides/video-data.ts (test in src/test/guide-videos.test.ts).
              `media-src 'self' blob: ${lagaamHls} https://hycfzwsdzghug7tt.public.blob.vercel-storage.com`,
              // MapLibre: worker from /vendor/ (same origin); blob: for its fallback.
              "worker-src 'self' blob:",
              "frame-src 'self' https://accounts.google.com https://www.google.com/recaptcha/",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self' https://accounts.google.com",
              "frame-ancestors 'none'",
              "upgrade-insecure-requests",
            ].join("; "),
          },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/admin/staff",
        destination: "/admin/users",
        permanent: true,
      },
      {
        source: "/transport-admin/system/staff",
        destination: "/transport-admin/system/users",
        permanent: true,
      },
      {
        source: "/transport-manager/routes/:path*",
        destination: "/transport-admin/routes/:path*",
        permanent: true,
      },
      {
        source: "/transport-manager/routes",
        destination: "/transport-admin/routes",
        permanent: true,
      },
      {
        source: "/staff/:path*",
        destination: "/transport-admin/:path*",
        permanent: true,
      },
      {
        source: "/staff",
        destination: "/transport-admin",
        permanent: true,
      },
      {
        source: "/transport-head/:path*",
        destination: "/transport-manager/:path*",
        permanent: true,
      },
      {
        source: "/transport-head",
        destination: "/transport-manager",
        permanent: true,
      },
      {
        source: "/track",
        destination: "/portal",
        permanent: true,
      },
      {
        source: "/radar",
        destination: "/portal",
        permanent: true,
      },
      {
        source: "/transport",
        destination: "/transport-manager",
        permanent: true,
      },
      // Pages that only redirected (removed in the Phase 0 cleanup)
      { source: "/portal/late", destination: "/portal/radar?action=sos", permanent: false },
      { source: "/transport-admin/billing/qr", destination: "/transport-admin/billing/approvals", permanent: true },
      { source: "/transport-admin/academics/campuses", destination: "/admin/campuses", permanent: true },
      { source: "/transport-admin/campuses", destination: "/admin/campuses", permanent: true },
      { source: "/transport-admin/academics/classes", destination: "/transport-admin/classes", permanent: true },
      { source: "/transport-admin/routes/stops/:path*", destination: "/transport-admin/routes", permanent: true },
      { source: "/transport-admin/routes/corridors", destination: "/transport-admin/routes", permanent: true },
      { source: "/transport-manager/flowchart", destination: "/transport-manager/trips", permanent: true },
    ];
  },
};

export default nextConfig;
