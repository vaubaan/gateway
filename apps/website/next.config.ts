import type { NextConfig } from 'next';
import { createMDX } from 'fumadocs-mdx/next';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { macDownloadRedirects } from './src/site/desktop-download';
import { desktopUpdateRedirect } from './src/site/desktop-update';
import { SITE_REDIRECTS } from './src/site/redirects';

/**
 * The `@vaubaan/*` workspaces this app imports as TypeScript source, read
 * from its own package.json so the list is written once.
 */
function workspaceDependencies(): string[] {
  const parsed: unknown = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'));
  const deps =
    typeof parsed === 'object' && parsed !== null
      ? (parsed as { dependencies?: Record<string, string> }).dependencies
      : undefined;
  return Object.keys(deps ?? {}).filter((name) => name.startsWith('@vaubaan/'));
}

/** The released gateway version, from the file the release preparation writes. */
function releasedGateway(): string {
  const parsed: unknown = JSON.parse(
    readFileSync(resolve(__dirname, 'src/content/releases.json'), 'utf8'),
  );
  const gateway =
    typeof parsed === 'object' && parsed !== null
      ? (parsed as { gateway?: unknown }).gateway
      : undefined;
  if (typeof gateway !== 'string') throw new Error('src/content/releases.json has no gateway');
  return gateway;
}

const nextConfig: NextConfig = {
  // `npm run type-check` has checked this app when VAUBAAN_BUILD_TYPECHECKED=1
  // (`npm run ci`, the CI jobs that build): the build skips its second tsc pass.
  // Any other build (the image, a developer's) type-checks as usual.
  typescript: { ignoreBuildErrors: process.env.VAUBAAN_BUILD_TYPECHECKED === '1' },
  transpilePackages: workspaceDependencies(),
  poweredByHeader: false,
  // The former connect pages answer on the plugin page (src/site/redirects.ts); the
  // desktop app's update manifest and its downloads are the released version's
  // (src/site/desktop-update.ts, src/site/desktop-download.ts).
  redirects: async () => [
    ...SITE_REDIRECTS,
    desktopUpdateRedirect(releasedGateway()),
    ...macDownloadRedirects(releasedGateway()),
  ],

  // The site sets no cookie and loads nothing from a third party (website spec §1.1).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
      {
        // The same address answers HTML or Markdown depending on Accept (src/proxy.ts).
        source:
          '/:section(docs|plugins|trust|privacy|how-it-works|teams|consultants|try|write-a-plugin)/:rest*',
        headers: [{ key: 'Vary', value: 'Accept' }],
      },
    ];
  },
};

// Compiles content/docs (source.config.ts) into .source/ (ADR website-nextjs-on-vercel D2).
const withMDX = createMDX();

export default withMDX(nextConfig);
