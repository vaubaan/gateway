/**
 * `/download/mac` and `/download/mac-intel` send the reader to the `.dmg` of the released
 * gateway, the name desktop.yml gives it, and never to a version the release preparation did
 * not write.
 */
import { describe, expect, it } from 'vitest';

import releases from '../../../src/content/releases.json';
import {
  MAC_DOWNLOAD,
  MAC_INTEL_DOWNLOAD,
  macDownloadRedirects,
  releasedAppLabel,
} from '../../../src/site/desktop-download';

describe('Mac app downloads', () => {
  it('redirect to the disk image of each architecture, temporarily', () => {
    expect(macDownloadRedirects('2.0.0-alpha.33')).toEqual([
      {
        source: MAC_DOWNLOAD.path,
        destination:
          'https://github.com/vaubaan/gateway/releases/download/v2.0.0-alpha.33/Vaubaan-2.0.0-alpha.33-arm64.dmg',
        permanent: false,
      },
      {
        source: MAC_INTEL_DOWNLOAD.path,
        destination:
          'https://github.com/vaubaan/gateway/releases/download/v2.0.0-alpha.33/Vaubaan-2.0.0-alpha.33-x64.dmg',
        permanent: false,
      },
    ]);
  });

  it('follow the version releases.json names', () => {
    for (const redirect of macDownloadRedirects(releases.gateway)) {
      expect(redirect.destination).toContain(`/v${releases.gateway}/Vaubaan-${releases.gateway}-`);
    }
  });

  it('refuse what is not a release version', () => {
    expect(() => macDownloadRedirects('../x')).toThrow(/not a release version/);
  });

  it('say the version, and the stage of a pre-release', () => {
    expect(releasedAppLabel({ gateway: '2.0.0-alpha.33', prerelease: true })).toBe(
      'Vaubaan 2.0.0-alpha.33, alpha',
    );
    expect(releasedAppLabel({ gateway: '2.0.0', prerelease: false })).toBe('Vaubaan 2.0.0');
  });
});
