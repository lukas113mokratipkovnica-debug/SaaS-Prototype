import type { NextConfig } from 'next';

/** The API is reached through a same-origin rewrite, so session cookies and CSRF checks stay first-party. */
const apiOrigin = process.env.API_INTERNAL_ORIGIN ?? 'http://127.0.0.1:3001';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@saas/contracts'],
  // The shell serves no raster images. Turning the image optimizer off keeps its native image
  // library (an optional dependency with an LGPL binary, see docs/INTEGRATIONS.md) out of the runtime path.
  images: { unoptimized: true },
  rewrites: () => Promise.resolve([{ source: '/v1/:path*', destination: `${apiOrigin}/v1/:path*` }]),
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        // The Content-Security-Policy is set per request with a nonce in `proxy.ts`.
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
    ]),
};

export default config;
