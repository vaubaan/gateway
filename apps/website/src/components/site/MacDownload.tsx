/**
 * The Mac app's download (website spec §2.1, item 1): one button for Apple silicon, the Intel
 * build one click away, the released version and its stage, Windows said not yet available
 * with no button, and the docker command for every other system. The addresses are the
 * site's `/download/…` redirects (src/site/desktop-download.ts), moved by each release.
 */
import Link from 'next/link';

import releases from '@/content/releases.json';
import { MAC_DOWNLOAD, MAC_INTEL_DOWNLOAD, releasedAppLabel } from '@/site/desktop-download';

import { buttonVariants } from '../ui/button';

/** The download button, as the primary action of a row of actions. */
export function MacDownloadButton() {
  return (
    <a className={buttonVariants({ size: 'lg' })} href={MAC_DOWNLOAD.path}>
      Download for Mac
    </a>
  );
}

/** The line under the actions: version, the other Mac, Windows, the other systems. */
export function MacDownloadNote({ className }: { readonly className?: string }) {
  return (
    <p className={className}>
      {releasedAppLabel(releases)}, for {MAC_DOWNLOAD.label} Macs ·{' '}
      <a href={MAC_INTEL_DOWNLOAD.path}>{MAC_INTEL_DOWNLOAD.label} Mac</a> · Windows: not available
      yet ·{' '}
      <Link href="/docs/install/on-your-computer" prefetch={false}>
        Linux or Windows: one docker run
      </Link>
    </p>
  );
}
