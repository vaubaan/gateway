/**
 * The Mac app's downloads (website spec §2.1, item 1; §2.4 bis): `/download/mac` and
 * `/download/mac-intel`, temporary redirects to the `.dmg` attached to the GitHub release
 * of the released gateway (`releases.json`, written by the release preparation). Every page
 * that offers the app links to these two addresses, so the next release moves them all.
 * Until the release job has attached the files the redirect ends on a 404, as
 * `/desktop/latest.json` does.
 */
import { GITHUB_REPO } from './constants';
import { assertReleaseVersion } from './desktop-update';

export interface MacDownload {
  /** The site's address of the download. */
  readonly path: string;
  /** The suffix of the release's `.dmg` (`Vaubaan-<version>-<arch>.dmg`, desktop.yml). */
  readonly arch: 'arm64' | 'x64';
  /** What the reader recognises their Mac by. */
  readonly label: string;
}

export const MAC_DOWNLOAD: MacDownload = {
  path: '/download/mac',
  arch: 'arm64',
  label: 'Apple silicon',
};

export const MAC_INTEL_DOWNLOAD: MacDownload = {
  path: '/download/mac-intel',
  arch: 'x64',
  label: 'Intel',
};

export const MAC_DOWNLOADS: readonly MacDownload[] = [MAC_DOWNLOAD, MAC_INTEL_DOWNLOAD];

/** The `.dmg` of `download` in the GitHub release of `version`. */
export function macDiskImageUrl(version: string, download: MacDownload): string {
  assertReleaseVersion(version);
  return `${GITHUB_REPO}/releases/download/v${version}/Vaubaan-${version}-${download.arch}.dmg`;
}

/** The redirects of the two downloads, for the released gateway `version`. */
export function macDownloadRedirects(version: string): {
  readonly source: string;
  readonly destination: string;
  readonly permanent: false;
}[] {
  return MAC_DOWNLOADS.map((download) => ({
    source: download.path,
    destination: macDiskImageUrl(version, download),
    permanent: false,
  }));
}

/** What the site says of the released app: its version and, for a pre-release, its stage. */
export function releasedAppLabel(release: {
  readonly gateway: string;
  readonly prerelease: boolean;
}): string {
  assertReleaseVersion(release.gateway);
  const stage = /-([a-z]+)\./.exec(release.gateway)?.[1];
  return release.prerelease && stage !== undefined
    ? `Vaubaan ${release.gateway}, ${stage}`
    : `Vaubaan ${release.gateway}`;
}
